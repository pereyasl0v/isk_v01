"""Read-only WB API synchronization and analytics for seller accounts."""
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from threading import Lock
from time import monotonic, sleep

from .legacy import MOSCOW_TZ
from .catalog_movement import wb_pending
from .wb_fbs_tracking import stages, start_day
from .wildberries import Wildberries, WildberriesApiError

FINANCE = 'https://finance-api.wildberries.ru/api/finance/v1/sales-reports'
ANALYTICS = 'https://seller-analytics-api.wildberries.ru/api/analytics/v1/stocks-report'
STATISTICS = 'https://statistics-api.wildberries.ru/api/v1/supplier'
PAGE_SIZE = 100000
KINDS = ('finance', 'stocks', 'activity')
ACTIVITY_REFRESH_SECONDS = 600
ORDER_FEED = 'https://seller-analytics-api.wildberries.ru/api/analytics/v1/order-feed'
ORDER_FEED_VERSION = 1


class AnalyticsClient(Wildberries):
    def __init__(self, token, store=None, account_id=None):
        super().__init__(token)
        self.store = store
        self.account_id = account_id
        self.last_request = {}

    def fetch(self, url, category, response_type=list, *, body=None, params=None, interval=60):
        limit_key = url
        if '/api/v1/supplies' in url:
            limit_key = 'wb-supplies-goods' if url.endswith('/goods') else 'wb-supplies-list'
        if self.store:
            delay = self.store.reserve_wb_request(self.account_id, limit_key, interval)
        else:
            delay = interval - (monotonic() - self.last_request.get(limit_key, float('-inf')))
        if delay > 0:
            sleep(delay)
        self.last_request[limit_key] = monotonic()
        try:
            return self._request(url, f'Для этого запроса WB нужен доступ «{category}».',
                                 response_type, operation='загрузить аналитику', body=body,
                                 params=params, allow_empty=True)
        except WildberriesApiError as exc:
            if self.store and exc.status_code == 429:
                self.store.postpone_wb_request(self.account_id, limit_key, exc.retry_after)
            raise

    def finance(self, start, end):
        period = {'dateFrom': str(start), 'dateTo': str(end), 'period': 'daily'}
        reports = []
        while True:
            batch = self.fetch(f'{FINANCE}/list', 'Финансы',
                               body={**period, 'limit': 1000, 'offset': len(reports)})
            reports.extend(batch)
            if len(batch) < 1000:
                break
        reports = [r for r in reports if str(start) <= r['dateFrom'][:10]
                   and r['dateTo'][:10] <= str(end)]
        details = []
        if reports:
            cursor = 0
            while True:
                batch = self.fetch(f'{FINANCE}/detailed', 'Финансы',
                                   body={**period, 'limit': PAGE_SIZE, 'rrdId': cursor})
                if not batch:
                    break
                details.extend(batch)
                next_cursor = int(batch[-1]['rrdId'])
                if next_cursor <= cursor:
                    raise WildberriesApiError('WB повторил страницу финансового отчёта.')
                cursor = next_cursor
                if len(batch) < PAGE_SIZE:
                    break
        result = summarize_finance(reports, details)
        by_day = defaultdict(list)
        report_days = {}
        for report in reports:
            day = report['dateFrom'][:10]
            if day != report['dateTo'][:10]:
                raise WildberriesApiError('WB вернул многодневный отчёт при запросе ежедневных.')
            by_day[day].append(report)
            report_days[int(report['reportId'])] = day
        day_details = defaultdict(list)
        for row in details:
            day = report_days.get(int(row['reportId']))
            if day is not None:
                day_details[day].append(row)
        result['days'] = {day: summarize_finance(group, day_details[day])
                          for day, group in by_day.items()}
        return result

    def stocks(self):
        rows = []
        for endpoint, model in (('wb-warehouses', 'FBW'), ('seller-warehouses', 'FBS')):
            offset = 0
            while True:
                payload = self.fetch(f'{ANALYTICS}/{endpoint}', 'Аналитика', dict,
                                     body={'nmIds': [], 'limit': PAGE_SIZE, 'offset': offset}, interval=20)
                batch = payload['data']['items'] if payload else []
                rows.extend({
                    'nmId': str(r['nmId']), 'chrtId': str(r['chrtId']), 'model': model,
                    'warehouse_id': str(r['warehouseId']) if r.get('warehouseId') is not None else None,
                    'warehouse': r.get('warehouseName'),
                    'quantity': int(r['quantity']),
                    'to_client': int(r['inWayToClient']) if r.get('inWayToClient') is not None else None,
                    'from_client': int(r['inWayFromClient']) if r.get('inWayFromClient') is not None else None,
                } for r in batch)
                if len(batch) < PAGE_SIZE:
                    break
                offset += len(batch)
        try:
            products = self.stock_products(sorted({int(row['nmId']) for row in rows}))
        except WildberriesApiError:
            # Names are supplementary. A rate limit here must not discard the stocks.
            products = {}
        result = {'rows': rows, 'products': products}
        try:
            result['pending_fbw'] = wb_pending(self.fetch)
        except (WildberriesApiError, ValueError, TypeError, KeyError, AttributeError):
            # Optional supply permission must never block the stock snapshot.
            result['pending_fbw'] = None
        try:
            result['catalog'] = self.product_cards()
            result['products'].update({card['id']: card['name'] or card['offer_id'] or card['id'] for card in result['catalog']})
        except WildberriesApiError as exc:
            # Missing Content access must never discard stocks or a previous catalogue.
            result['catalog_error'] = str(exc)
        return result

    def stock_products(self, item_ids):
        url = 'https://seller-analytics-api.wildberries.ru/api/v2/stocks-report/products/products'
        day = str(today() - timedelta(days=1))
        products = {}
        for offset in range(0, len(item_ids), 1000):
            ids = item_ids[offset:offset+1000]
            payload = self.fetch(url, 'Аналитика', dict, interval=20, body={
                'nmIDs': ids, 'currentPeriod': {'start': day, 'end': day},
                'stockType': '', 'skipDeletedNm': False,
                'orderBy': {'field': 'avgOrders', 'mode': 'asc'},
                'availabilityFilters': ['deficient', 'actual', 'balanced', 'nonActual',
                                        'nonLiquid', 'invalidData'],
                'limit': len(ids), 'offset': 0,
            })
            for item in (payload.get('data') or {}).get('items') or []:
                name = str(item.get('name') or '').strip()
                if item.get('nmID') is not None and name:
                    products[str(item['nmID'])] = name
        return products

    def product_cards(self):
        """Complete WB content catalogue, including cards with no stock/orders."""
        url = 'https://content-api.wildberries.ru/content/v2/get/cards/list'
        cursor = {'limit': 100}
        cards = {}
        seen = set()
        while True:
            payload = self.fetch(url, 'Контент', dict, interval=1,
                                 body={'settings': {'cursor': cursor, 'filter': {'withPhoto': -1}}})
            if not isinstance(payload.get('cards'), list):
                raise WildberriesApiError('WB вернул некорректный каталог товаров.')
            for row in payload['cards']:
                item_id = str(row.get('nmID') or '')
                if not item_id.isdigit() or len(item_id) > 30:
                    continue
                cards[item_id] = {'id': item_id, 'name': str(row.get('title') or ''),
                    'offer_id': str(row.get('vendorCode') or ''), 'imt_id': str(row.get('imtID') or ''),
                    'brand': str(row.get('brand') or ''), 'subject': str(row.get('subjectName') or ''),
                    'barcodes': sorted({str(code) for size in row.get('sizes') or [] for code in size.get('skus') or []})}
            if len(payload['cards']) < 100:
                break
            next_cursor = payload.get('cursor') or {}
            marker = (next_cursor.get('updatedAt'), next_cursor.get('nmID'))
            if not all(value is not None for value in marker) or marker in seen:
                raise WildberriesApiError('WB повторил страницу каталога товаров.')
            seen.add(marker)
            cursor = {'limit': 100, 'updatedAt': marker[0], 'nmID': marker[1]}
        return list(cards.values())

    def order_feed(self, start, end):
        """WB's complete live feed. Period is CURRENT STATUS time, not creation.

        Contract: https://dev.wildberries.ru/api/swagger/yaml/ru/11-analytics.yaml
        Keep the first snapshotTime unchanged across offset pages.
        """
        oldest = today() - timedelta(days=30)
        if end < oldest:
            return []
        first = datetime.combine(max(start, oldest), datetime.min.time(), MOSCOW_TZ)
        last = min(datetime.combine(end, datetime.max.time(), MOSCOW_TZ), datetime.now(MOSCOW_TZ))
        period = {'start': first.isoformat(), 'end': last.isoformat()}
        offset, limit, snapshot = 0, 10000, None
        orders = {}
        while True:
            pagination = {'limit': limit, 'offset': offset}
            if snapshot is not None:
                pagination['snapshotTime'] = snapshot
            response = self.fetch(ORDER_FEED, 'Аналитика', dict,
                                  body={'selectedPeriod': period, 'pagination': pagination})
            data = response.get('data')
            if not isinstance(data, dict) or not isinstance(data.get('orders'), list):
                raise WildberriesApiError('WB не вернул массив data.orders в Ленте заказов. Сохранённая история не изменена.')
            batch = data['orders']
            current_snapshot = data.get('snapshotTime')
            if current_snapshot is not None and not isinstance(current_snapshot, str):
                raise WildberriesApiError('WB вернул неверный тип snapshotTime в Ленте заказов. Сохранённая история не изменена.')
            current_snapshot = current_snapshot if current_snapshot and current_snapshot.strip() else None
            if snapshot is not None and current_snapshot is not None and snapshot != current_snapshot:
                raise WildberriesApiError('WB изменил снимок Ленты заказов во время выгрузки. Повторите обновление.')
            # A short page is complete: no cursor is consumed, so missing/empty
            # snapshotTime must not discard otherwise valid orders. Full pages
            # require a stable first cursor before requesting another offset.
            if snapshot is None:
                snapshot = current_snapshot
            if len(batch) >= limit and snapshot is None:
                raise WildberriesApiError('WB не вернул snapshotTime для следующей страницы Ленты заказов. Сохранённая история не изменена.')
            before = len(orders)
            for row in batch:
                if row.get('status') not in ('created', 'buyout', 'cancel', 'return', 'returnDefective'):
                    raise WildberriesApiError('WB вернул неизвестный статус Ленты заказов. Сохранённая история не изменена.')
                orders[str(row['srid'])] = row
            if len(batch) < limit:
                return list(orders.values())
            if len(orders) == before:
                raise WildberriesApiError('WB повторил страницу Ленты заказов. Повторите обновление.')
            offset += len(batch)

    def activity(self, start, end):
        # Legacy sales retain actual buyout/return event dates for the chart.
        # The complete feed is authoritative for order identities and statuses.
        result = self.statistics_activity(start, end)
        orders = {row['id']: row for row in result['history_orders']}
        for row in self.order_feed(start, end):
            identity = str(row['srid'])
            previous = orders.get(identity, {})
            status = {'created': 'ordered', 'buyout': 'sold', 'cancel': 'cancelled',
                      'return': 'returned', 'returnDefective': 'returned'}[row['status']]
            orders[identity] = {**previous, 'id': identity,
                'number': previous.get('number') or identity,
                'date': moscow_timestamp(row['createdAt']),
                'changed_at': moscow_timestamp(row['updatedAt']),
                'sku': str(row['nmId']), 'article': previous.get('article', ''),
                'size': previous.get('size', ''), 'barcode': previous.get('barcode', ''),
                'warehouse': row['warehouseName'], 'model': 'FBS' if row['isMp'] else 'FBW',
                'status': status, 'cancelled': status == 'cancelled',
                'cancel_type': row.get('cancelType'), 'quantity': 1, 'source': 'order_feed'}
        result['history_orders'] = list(orders.values())
        result['order_feed_version'] = ORDER_FEED_VERSION
        result['order_feed_from'] = str(max(start, today() - timedelta(days=30))) if end >= today() - timedelta(days=30) else None
        return recount_demand(all_created_orders(result), start, end)

    def statistics_activity(self, start, end):
        daily = defaultdict(lambda: {'orders': 0, 'sales': 0, 'returns': 0})
        demand = defaultdict(int)
        demand_by_day = defaultdict(int)
        by_item = defaultdict(lambda: {'orders': 0, 'sales': 0, 'returns': 0})
        articles = {}
        history_orders = {}
        history_sales = {}
        for endpoint, identity in (('orders', 'srid'), ('sales', 'saleID')):
            cursor = f'{start}T00:00:00'
            unique = {}
            while True:
                batch = self.fetch(f'{STATISTICS}/{endpoint}', 'Статистика',
                                   params={'dateFrom': cursor, 'flag': 0})
                if not batch:
                    break
                for row in batch:
                    unique[row[identity]] = row
                next_cursor = batch[-1]['lastChangeDate']
                if len(batch) < 80000:
                    break
                if next_cursor <= cursor:
                    raise WildberriesApiError('WB повторил страницу оперативной статистики.')
                cursor = next_cursor
            for row in unique.values():
                if endpoint == 'orders':
                    order_id = str(row['srid'])
                    history_orders[order_id] = {
                        'id': order_id, 'number': str(row.get('gNumber') or order_id),
                        'date': str(row['date']), 'changed_at': str(row['lastChangeDate']),
                        'sku': str(row['nmId']), 'article': str(row.get('supplierArticle') or ''),
                        'barcode': str(row.get('barcode') or ''), 'size': str(row.get('techSize') or ''),
                        'warehouse': str(row.get('warehouseName') or ''),
                        'model': {'Склад WB':'FBW','Склад продавца':'FBS'}.get(row.get('warehouseType')),
                        'cancelled': bool(row.get('isCancel')), 'quantity': 1,
                    }
                elif row.get('srid') and str(row['saleID']).startswith(('S', 'R')):
                    order_id = str(row['srid'])
                    event = {'order_id': order_id, 'sale_id': str(row['saleID']),
                             'status': 'returned' if str(row['saleID']).startswith('R') else 'sold',
                             'date': str(row['date']), 'changed_at': str(row['lastChangeDate'])}
                    if sale_event_key(event) >= sale_event_key(history_sales.get(order_id, {})):
                        history_sales[order_id] = event
                day = row['date'][:10]
                if not str(start) <= day <= str(end):
                    continue
                item = str(row['nmId'])
                if row.get('supplierArticle'):
                    articles[item] = str(row['supplierArticle'])
                if endpoint == 'orders':
                    # Ordered means all created positions, even if later cancelled.
                    daily[day]['orders'] += 1
                    by_item[(item, day)]['orders'] += 1
                    if row.get('isCancel'):
                        continue
                    warehouse_type = row.get('warehouseType')
                    model = {'Склад WB': 'FBW', 'Склад продавца': 'FBS'}.get(warehouse_type)
                    if model:
                        demand[(str(row['nmId']), model)] += 1
                        demand_by_day[(str(row['nmId']), model, day)] += 1
                elif str(row['saleID']).startswith('R'):
                    daily[day]['returns'] += 1
                    by_item[(item, day)]['returns'] += 1
                elif str(row['saleID']).startswith('S'):
                    daily[day]['sales'] += 1
                    by_item[(item, day)]['sales'] += 1
        days = (str(start + timedelta(days=i)) for i in range((end - start).days + 1))
        return {'days': [{'date': day, **daily[day]} for day in days],
                'by_item': [{'nmId': item, 'date': day, **counts}
                            for (item, day), counts in sorted(by_item.items())],
                'articles': articles,
                'history_orders': list(history_orders.values()),
                'history_sales': list(history_sales.values()),
                'demand_by_day': [{'nmId': item, 'model': model, 'date': day, 'orders': count}
                                  for (item, model, day), count in demand_by_day.items()],
                'demand': [{'nmId': item, 'model': model, 'orders': count}
                           for (item, model), count in demand.items()]}


def decimal(value):
    return Decimal(str(value or 0))


def rubles(value):
    return float(value.quantize(Decimal('0.01')))


def summarize_finance(reports, details):
    ids = {int(r['reportId']) for r in reports}
    if any(r.get('currency') != 'RUB' for r in reports):
        raise WildberriesApiError('В выбранном периоде есть отчёты в валюте, отличной от RUB.')
    items = defaultdict(int)
    by_article = defaultdict(lambda: defaultdict(int))
    shared_ads = 0
    loaded = set()
    seen = set()
    for row in details:
        report_id = int(row['reportId'])
        key = (report_id, int(row['rrdId']))
        if report_id not in ids or key in seen:
            continue
        seen.add(key)
        loaded.add(report_id)
        document = str(row.get('docTypeName') or '').strip().casefold()
        code = str(row.get('nmId') or '0')
        reason = str(row.get('bonusTypeName') or '').casefold()
        is_ad = 'реклам' in reason or 'продвижен' in reason
        if code == '0' and is_ad:
            shared_ads += int(round(decimal(row.get('deduction')) * 100))
        if code != '0':
            money = by_article[code]
            sign = -1 if document == 'возврат' else 1
            for field, key in [('gross', 'retailAmount'), ('transfer', 'forPay'),
                               ('commission', 'ppvzSalesCommission'), ('acquiring', 'acquiringFee')]:
                money[field] += sign * int(round(decimal(row.get(key)) * 100))
            for field, key in [('delivery', 'deliveryService'), ('storage', 'paidStorage'),
                               ('processing', 'paidAcceptance'), ('other', 'penalty')]:
                money[field] += int(round(decimal(row.get(key)) * 100))
            money['ads' if is_ad else 'other'] += int(round(decimal(row.get('deduction')) * 100))
            money['other'] -= int(round(decimal(row.get('additionalPayment')) * 100))
        if document in {'продажа', 'возврат'}:
            item = (str(row.get('nmId') or ''), str(row.get('vendorCode') or ''),
                    str(row.get('techSize') or ''), str(row.get('sku') or ''))
            items[item] += (-1 if document == 'возврат' else 1) * abs(int(row['quantity']))
    fields = {'sales': 'retailAmountSum', 'for_pay': 'forPaySum', 'delivery': 'deliveryServiceSum',
              'storage': 'paidStorageSum', 'processing': 'paidAcceptanceSum', 'payable': 'bankPaymentSum'}
    return {
        'by_article': {k: dict(v) for k, v in by_article.items()}, 'shared_ads': shared_ads,
        'reports': [{'id': str(r['reportId']), 'start': r['dateFrom'][:10], 'end': r['dateTo'][:10],
                     'type': r.get('reportType'), 'detail': int(r['reportId']) in loaded,
                     **{key: rubles(decimal(r[field])) for key, field in fields.items()}} for r in reports],
        'totals': {key: rubles(sum((decimal(r[field]) for r in reports), Decimal(0)))
                   for key, field in fields.items()},
        'items': [{'nmId': k[0], 'article': k[1], 'size': k[2], 'barcode': k[3], 'quantity': qty}
                  for k, qty in sorted(items.items()) if qty],
    }


def moscow_timestamp(value):
    value = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    if value.tzinfo is None:
        value = value.replace(tzinfo=MOSCOW_TZ)
    return value.astimezone(MOSCOW_TZ).replace(tzinfo=None).isoformat()


def recount_demand(activity, start, end):
    demand = defaultdict(int)
    for row in activity.get('history_orders', []):
        day = row['date'][:10]
        if str(start) <= day <= str(end) and not row.get('cancelled') and row.get('model') in ('FBW', 'FBS'):
            demand[(row['sku'], row['model'], day)] += 1
    totals = defaultdict(int)
    for (item, model, day), count in demand.items():
        totals[(item, model)] += count
    return {**activity,
            'demand_by_day': [{'nmId': item, 'model': model, 'date': day, 'orders': count}
                              for (item, model, day), count in sorted(demand.items())],
            'demand': [{'nmId': item, 'model': model, 'orders': count}
                       for (item, model), count in sorted(totals.items())]}


def all_created_orders(activity):
    """Repair older net-order chart snapshots from their durable SRID history.

    This is local: no WB request, no change to sales or non-cancelled demand.
    Snapshots predating detailed history retain their original aggregates until
    the normal synchronization downloads that history.
    """
    if not activity or not isinstance(activity.get('history_orders'), list):
        return activity
    counts = defaultdict(int)
    unique = {}
    for row in activity['history_orders']:
        if row.get('changed_at', '') >= unique.get(row['id'], {}).get('changed_at', ''):
            unique[row['id']] = row
    days = {row['date']: {**row, 'orders': 0} for row in activity.get('days', [])}
    items = {(str(row['nmId']), row['date']): {**row, 'orders': 0}
             for row in activity.get('by_item', [])}
    for row in unique.values():
        day = row['date'][:10]
        if day not in days:
            continue
        counts[(str(row['sku']), day)] += 1
    for (item, day), count in counts.items():
        days[day]['orders'] += count
        point = items.setdefault((item, day), {'nmId': item, 'date': day, 'sales': 0, 'returns': 0})
        point['orders'] = count
    return {**activity, 'days': [days[day] for day in sorted(days)],
            'by_item': [items[key] for key in sorted(items)]}


def activity_fresh(previous, start, end, now=None):
    if not previous or previous.get('start', '9999') > str(start) or previous.get('end', '') < str(end):
        return False
    try:
        updated = datetime.fromisoformat(previous['at'].replace('Z', '+00:00'))
        age = ((now or datetime.now(timezone.utc)) - updated).total_seconds()
    except (KeyError, TypeError, ValueError):
        return False
    return 0 <= age < ACTIVITY_REFRESH_SECONDS


def sale_event_key(row):
    return (row.get('date', ''), row.get('changed_at', ''), row.get('status') == 'returned', row.get('sale_id', ''))


def merge_activity_history(previous, recent, start, end):
    orders = {}
    for row in previous.get('history_orders', []) + recent.get('history_orders', []):
        old = orders.get(row['id'], {})
        if (row.get('source') == 'order_feed', row.get('changed_at', '')) >= (old.get('source') == 'order_feed', old.get('changed_at', '')):
            orders[row['id']] = row
    orders = {key: row for key, row in orders.items() if str(start) <= row['date'][:10] <= str(end)}
    sales = {}
    for row in previous.get('history_sales', []) + recent.get('history_sales', []):
        key = row['order_id']
        if key in orders and sale_event_key(row) >= sale_event_key(sales.get(key, {})):
            sales[key] = row
    return {'history_orders': sorted(orders.values(), key=lambda row: (row['date'], row['id']), reverse=True),
            'history_sales': list(sales.values())}


def retained_activity_period(previous, start, end):
    """All WB views share one durable window; a narrow refresh must not trim it."""
    previous=previous or {}
    try:
        start=min(start,date.fromisoformat(previous['start']))
        end=max(end,date.fromisoformat(previous['end']))
    except (KeyError,ValueError,TypeError):
        pass
    return max(start,today()-timedelta(days=89)),min(end,today())


def refresh_activity(api, previous, start, end, incremental):
    recent_start = max(start, today() - timedelta(days=1))
    historical_days = {
        str(start + timedelta(days=i)) for i in range(max(0, (recent_start - start).days))
    }
    cached_days = {row['date'] for row in (previous or {}).get('days', [])}
    if (not incremental or end != today() or not previous or 'demand_by_day' not in previous
            or 'history_orders' not in previous or previous.get('order_feed_version') != ORDER_FEED_VERSION
            or not historical_days.issubset(cached_days)):
        result = api.activity(start, end)
        result.update(merge_activity_history(previous or {}, result, start, end))
        return result
    recent = api.activity(recent_start, end)
    result = {'articles': {**previous.get('articles', {}), **recent.get('articles', {})},
              'order_feed_version': recent.get('order_feed_version'),
              'order_feed_from': previous.get('order_feed_from') or recent.get('order_feed_from')}
    for field in ('days', 'by_item', 'demand_by_day'):
        result[field] = sorted(
            [row for row in previous.get(field, []) if str(start) <= row['date'] < str(recent_start)]
            + recent.get(field, []),
            key=lambda row: (row['date'], row.get('nmId', ''), row.get('model', '')),
        )
    demand = defaultdict(int)
    for row in result['demand_by_day']:
        demand[(row['nmId'], row['model'])] += row['orders']
    result['demand'] = [{'nmId': item, 'model': model, 'orders': count}
                        for (item, model), count in sorted(demand.items())]
    result.update(merge_activity_history(previous, recent, start, end))
    return result


class SyncJobs:
    def __init__(self):
        self.lock = Lock()
        self.status = {}

    def begin(self, account_id):
        with self.lock:
            if self.status.get(account_id, {}).get('running'):
                return False
            self.status[account_id] = {'running': True}
            return True

    def get(self, account_id):
        with self.lock:
            return self.status.get(account_id, {'running': False})

    def run(self, store, account_id, token, kind, start, end, incremental=False, finance_days=None):
        errors = []
        try:
            api = AnalyticsClient(token, store, account_id)
            sections = ('activity', 'stocks') if kind == 'account' else (kind,)
            for section in sections:
                try:
                    if section == 'stocks':
                        payload = api.stocks()
                        try:
                            articles = {}
                            payload['fbs_stages'] = stages(api.fetch, start_day(), articles)
                            payload['fbs_articles'] = articles
                        except (WildberriesApiError, ValueError, TypeError, KeyError, AttributeError):
                            # Missing Marketplace permissions must not discard inventory.
                            payload['fbs_stages'] = None
                        previous = store.latest(f'wb:{account_id}', 'wb_stocks') or {}
                        if 'catalog' not in payload and 'catalog' in previous:
                            payload['catalog'] = previous['catalog']
                        known = {**(previous.get('products') or {}), **payload['products']}
                        payload['products'] = known
                    elif section == 'activity':
                        previous = store.latest(f'wb:{account_id}', 'wb_activity')
                        first,last=retained_activity_period(previous,start,end)
                        payload = refresh_activity(api, previous, first, last, incremental)
                        payload.update(start=str(first), end=str(last))
                        payload = recount_demand(all_created_orders(payload), first, last)
                    elif section == 'finance':
                        from .wb_finance import sync_finance
                        sync_finance(store, account_id, api, start, end, targets=finance_days)
                        continue
                    else:
                        payload = getattr(api, section)(start, end)
                        payload.update(start=str(start), end=str(end))
                    store.save(f'wb:{account_id}', f'wb_{section}', payload)
                except WildberriesApiError as exc:
                    errors.append(str(exc))
                    if section == 'finance':
                        from .wb_finance import record_failure
                        record_failure(store, account_id, exc)
                except Exception:
                    message = 'Не удалось обработать ответ WB или сохранить данные.'
                    errors.append(message)
                    if section == 'finance':
                        from .wb_finance import record_failure
                        record_failure(store, account_id, WildberriesApiError(message))
        except Exception:
            errors.append('Не удалось запустить обновление WB.')
        finally:
            with self.lock:
                self.status[account_id] = {'running': False, 'error': '; '.join(errors) or None}


jobs = SyncJobs()


def forecast(stocks, activity):
    if not stocks or not activity:
        return []
    days = (date.fromisoformat(activity['end']) - date.fromisoformat(activity['start'])).days + 1
    balance = defaultdict(int)
    for row in stocks['rows']:
        balance[(row['nmId'], row['model'])] += row['quantity']
    orders = {(r['nmId'], r['model']): r['orders'] for r in activity['demand']}
    result = []
    for item in balance.keys() | orders.keys():
        quantity = balance.get(item)
        count = orders.get(item, 0)
        result.append({'nmId': item[0], 'model': item[1], 'stock': quantity, 'orders': count,
                       'days_left': round(quantity * days / count, 1)
                       if count and quantity is not None else None})
    return sorted(result, key=lambda row: (row['days_left'] is None, row['days_left'] or 0, row['nmId']))


def today():
    return datetime.now(MOSCOW_TZ).date()
