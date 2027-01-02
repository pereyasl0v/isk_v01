"""Item contributions to the existing digitization statements. Amounts in kopecks."""
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
from time import time
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request

from . import digitization as oz, wb_finance
from .digitization_cache import combine_digitization_days, requested_days
from .first_sale import context
from .legacy import MOSCOW_TZ
from .wb_analytics import AnalyticsClient, jobs
from .wildberries import WildberriesApiError

router = APIRouter()


def cents(value):
    return int(round(Decimal(str(value or 0)) * 100))


def spread(rows, totals):
    """Keep signed direct charges. Divide only residuals by positive realization."""
    weights = [(sku, row['gross']) for sku, row in sorted(rows.items()) if row['gross'] > 0]
    base = sum(value for _, value in weights)
    unassigned = {}
    shares = defaultdict(dict)
    for field, amount in totals.items():
        rest = amount - sum(row[field] for row in rows.values())
        if not rest:
            continue
        if not base or field == 'gross':
            unassigned[field] = rest
            continue
        pos = paid = 0
        for sku, weight in weights:
            pos += weight
            target = round(Decimal(rest) * pos / base)
            if target != paid:
                shares[sku][field] = target - paid
                rows[sku][field] += target - paid
            paid = target
    return {'rows': {sku: {**row, 'shared': shares[sku]} for sku, row in rows.items()},
            'unassigned': unassigned}


def wb_breakdown(days, totals):
    rows = defaultdict(Counter)
    for day in days:
        for code, values in day['by_article'].items():
            rows[code].update(values)
    # forPay already includes commission, acquiring and seller discounts.
    # Bridge to that amount once, then to the report's bank payment.
    for row in rows.values():
        row['adjustments'] = row['transfer'] - row['gross'] + row['commission'] + row['acquiring']
    control = {key: cents(totals[key]) for key in ('delivery', 'storage', 'processing')}
    control['gross'] = cents(totals['sales'])
    control['adjustments'] = (cents(totals['for_pay']) - control['gross']
                              + sum(r['commission'] + r['acquiring'] for r in rows.values()))
    control['ads'] = sum(r['ads'] for r in rows.values()) + sum(d.get('shared_ads', 0) for d in days)
    control['other'] = (cents(totals['for_pay']) - cents(totals['payable'])
                        - sum(control[k] for k in ('delivery', 'storage', 'processing'))
                        - control['ads'])
    return spread(rows, control)


def ozon_breakdown(data, report):
    metrics = report['metrics']
    rows = defaultdict(Counter)
    for product in report['products']:
        row = rows[str(product['sku'])]
        row['gross'] = cents(product['realization'])
        row['discount'] = cents(product['discount_points'])
    types = oz._type_catalog(data.get('accrual_types') or [])
    fields = {oz.COMMISSION_BUCKET: 'commission', oz.LOGISTICS_BUCKET: 'delivery',
              oz.ACQUIRING_BUCKET: 'acquiring', oz.AD_BUCKET: 'ads',
              oz.STORAGE_BUCKET: 'storage', oz.COMPENSATION_BUCKET: 'compensation',
              oz.PAID_ACCEPTANCE_BUCKET: 'processing', oz.PENALTY_BUCKET: 'penalties'}
    daily = data.get('by_day_fee_rows') or []
    # Digitization only deducts unknown operation types with a negative net balance.
    other_types = Counter()
    for entry in data['accrual_rows']:
        key = str(entry.get('type_id', 'unknown'))
        other_types[key if key != 'unknown' else (key, entry.get('type_name'))] += cents(oz._number(entry.get('amount')))
    for is_daily, entries in [(False, data['accrual_rows']), (True, daily)]:
        for entry in entries:
            sku = str(entry.get('sku') or '0')
            if sku == '0':
                continue
            key = str(entry.get('type_id', 'unknown'))
            info = types.get(key, {})
            bucket = oz._bucket(entry.get('type_name') or info.get('name') or key, info.get('description'))
            field = fields.get(bucket)
            diagnostic = key if key != 'unknown' else (key, entry.get('type_name'))
            if bucket == oz.OTHER_BUCKET and other_types[diagnostic] < 0:
                field = 'other'
            if not field or is_daily != (bool(daily) and field in ('ads', 'acquiring')):
                continue
            value = cents(oz._number(entry.get('amount')))
            rows[sku][field] += value if field == 'compensation' else -value
    for buyout in data.get('buyout_products') or []:
        sku = str(buyout.get('sku') or '0')
        if sku == '0':
            continue
        n = abs(oz._number(buyout.get('quantity')))
        fee = cents(oz._number(buyout.get('seller_price_per_instance')) * n - oz._buyout_amount(buyout, n))
        rows[sku]['foreign'] += fee
        rows[sku]['commission'] += fee
    control = {k: cents(metrics[v]) for k, v in {
        'gross': 'realization', 'discount': 'discount_points', 'commission': 'nominal_commission',
        'delivery': 'logistics', 'storage': 'storage', 'ads': 'advertising', 'acquiring': 'acquiring',
        'processing': 'paid_acceptance', 'penalties': 'penalties', 'other': 'other_deductions',
        'compensation': 'compensations'}.items()}
    control['foreign'] = cents(report['components']['marketplace_buyout_commission'])
    return spread(rows, control)


def check_dates(first, last):
    if not 0 <= (last-first).days < 366 or last >= datetime.now(MOSCOW_TZ).date():
        raise HTTPException(422, 'Выберите до 366 завершённых дней.')


def needs_details(row):
    return row.get('reports') and all(r.get('detail') for r in row['reports']) and 'by_article' not in row


@router.get('/finance/{market}/{account_id}')
def finance(request: Request, market: Literal['wb','ozon'], account_id: str, date_from: date, date_to: date):
    check_dates(date_from, date_to)
    store, user, scope = context(request, market, account_id)
    days = store.digitization_days_between(scope, date_from, date_to)
    missing = len(requested_days(date_from, date_to)) - len(days)
    if market == 'wb':
        pending = sum(not row.get('reports') or not all(r.get('detail') for r in row['reports'])
                      for row in days)
        missing_details = sum(bool(needs_details(row)) for row in days)
        if missing_details or missing or pending:
            job = jobs.get(account_id)
            matching = any(str(date_from) <= day <= str(date_to) for day in job.get('detail_days', ()))
            return dict(missing=missing+pending, details=missing_details, running=job.get('running'),
                        loading_details=matching and job.get('running'),
                        error=job.get('error') if matching and missing_details else None)
        report = dict(wb_finance.combine(days), start=str(date_from), end=str(date_to))
        return dict(report=report, rate=store.wb_finance_inputs(account_id)['tax_rate'],
                    **wb_breakdown(days, report['totals']))
    if missing:
        return {'missing': missing}
    data = combine_digitization_days(days, date_from, date_to, date_to)
    exact = store.digitization_period(scope, str(date_from), str(date_to))
    if exact and exact.get('placement_cost') is not None:
        data['placement_cost'] = exact['placement_cost']
    try:
        report = oz.summarize(data)
        return dict(report=report, costs=store.digitization_product_costs(account_id),
                    partial=bool(data.get('buyout_error')), **ozon_breakdown(data, report))
    except (ValueError, KeyError, TypeError):
        raise HTTPException(422, 'Проверьте начисления Ozon в «Оцифровке».') from None


def enrich(store, scope, records):
    """Only add a breakdown to an unchanged statement. Never replace financial history."""
    count = 0
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        for day, fresh in records.items():
            raw = db.execute('SELECT payload FROM digitization_days WHERE client=? AND day=?',
                             (scope, day)).fetchone()
            if not raw:
                continue
            prior = store._decode_payload(raw[0])
            if (not needs_details(prior) or prior.get('items') != fresh.get('items')
                    or prior.get('totals') != fresh.get('totals')
                    or sorted(prior['reports'], key=lambda r: r['id']) !=
                    sorted(fresh['reports'], key=lambda r: r['id'])):
                continue
            prior['by_article'] = fresh['by_article']
            prior['shared_ads'] = fresh.get('shared_ads', 0)
            db.execute('UPDATE digitization_days SET payload=? WHERE client=? AND day=?',
                       (store._encode_payload(prior), scope, day))
            count += 1
    return count


def backfill(store, account_id, token, dates):
    error = None
    try:
        api = AnalyticsClient(token, store, account_id)
        scope = wb_finance.scope(account_id)
        start = min(dates)
        while start <= max(dates):
            end = min(start + timedelta(days=89), max(dates))
            selected = {str(d) for d in dates if start <= d <= end}
            if selected:
                days = api.finance(start, end)['days']
                if enrich(store, scope, {d: days[d] for d in selected if d in days}) != len(selected):
                    error = 'Детализация WB не совпала с сохранёнными отчётами. Проверьте период.'
            start = end + timedelta(days=1)
    except WildberriesApiError as exc:
        error = str(exc)
    except Exception:
        error = 'Не удалось получить детализацию WB. Повторите позже.'
    finally:
        with jobs.lock:
            jobs.status[account_id] = {'running': False, 'error': error, 'detail_days': list(map(str, dates))}


@router.post('/finance/wb/{account_id}/details')
def load_details(request: Request, account_id: str, date_from: date, date_to: date, background: BackgroundTasks):
    from . import main
    check_dates(date_from, date_to)
    account = main.connected_wb_account(request, account_id)
    dates = [date.fromisoformat(row['day']) for row in main.store.digitization_days_between(
        wb_finance.scope(account_id), date_from, date_to) if needs_details(row)]
    if not dates:
        return {'started': False}
    if wb_finance.status(main.store, account_id).get('retry_at', 0) > time():
        raise HTTPException(429, 'WB временно ограничил обновления. Попробуйте позже.')
    try:
        token = main.decrypt_wb_token(account['api_token_ciphertext'], main.ENCRYPTION_KEY)
    except (TypeError, ValueError):
        raise HTTPException(409, 'Обновите токен WB.') from None
    if not jobs.begin(account_id):
        raise HTTPException(409, 'Дождитесь завершения обновления WB.')
    with jobs.lock:
        jobs.status[account_id]['detail_days'] = list(map(str, dates))
    background.add_task(backfill, main.store, account_id, token, dates)
    return {'started': True}
