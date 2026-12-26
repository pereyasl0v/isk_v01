"""Shared catalog, scoped to the signed-in user's connected cabinets."""
from collections import Counter
from datetime import date, datetime, timedelta
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .legacy import MOSCOW_TZ
from .sales_finance import add_financial_sales

router = APIRouter(prefix='/api/catalog')


def sources(store, accounts):
    for account in accounts:
        if not account['connected']:
            continue
        wb = account['marketplace'] == 'wb'
        scope = ('wb:' if wb else 'account:') + account['id']
        stocks = store.latest(scope, 'wb_stocks' if wb else 'inventory') or {}
        activity = store.latest(scope, 'wb_activity' if wb else 'sales_analytics') or {}
        cards = {}

        def add(pid, **fields):
            pid = str(pid or '')
            if pid.isdigit() and len(pid) <= 30:
                card = cards.setdefault(pid, {'id': pid, 'key': scope + ':' + pid,
                                              'account': account['id'], 'market': account['marketplace']})
                card.update({k: v for k, v in fields.items() if v})

        if wb:
            for row in stocks.get('rows') or []:
                add(row['nmId'])
            for pid, article in (activity.get('articles') or {}).items():
                add(pid, name=article, offer_id=article)
            for row in activity.get('history_orders') or []:
                add(row.get('sku'), offer_id=row.get('article'))
            for pid, name in (stocks.get('products') or {}).items():
                add(pid, name=name)
        for row in stocks.get('catalog' if wb else 'products') or []:
            add(row.get('id') or row.get('product_id'), name=row.get('name'),
                offer_id=row.get('offer_id'), barcodes=row.get('barcodes'),
                sku=str(row.get('sku') or ''))
        balances, seller, transit = Counter(), Counter(), Counter()
        rows = stocks.get('rows' if wb else 'analytics')
        for row in rows or []:
            if wb:
                target = seller if row.get('model') == 'FBS' else balances
                target[str(row['nmId'])] += int(row['quantity'])
            else:
                balances[str(row['sku'])] += int(row['available_stock_count'])
                transit[str(row['sku'])] += int(row.get('transit_stock_count') or 0)
        for row in stocks.get('fbs_stocks') or []:
            seller[str(row['sku'])] += max(0, int(row.get('free_stock') or 0))
        for card in cards.values():
            sku = card['id'] if wb else card.get('sku')
            card['name'] = card.get('name') or card.get('offer_id') or card['id']
            known = rows is not None and sku and (wb or sku in balances)
            card['stock'] = balances[sku] if known else None
            card['transit'] = transit[sku] if known and not wb else None
            has_fbs = rows is not None if wb else stocks.get('fbs_stock_quantity') is not None
            card['seller'] = seller[sku] if has_fbs and sku else None
        yield account, scope, stocks, activity, list(cards.values())


def attach_series(store, scope, activity, days, cards):
    wb = scope.startswith('wb:')
    daily = store.digitization_days_between(scope, days[0], days[-1])
    sold, ordered = {}, {}
    provisional = set()
    if wb:
        if isinstance(activity.get('by_item'), list):
            for row in activity.get('days') or []:
                sold[row['date']] = Counter()
                ordered[row['date']] = Counter()
            for item in activity['by_item']:
                day, sku = item['date'], str(item['nmId'])
                if day in sold:
                    sold[day][sku] += item.get('sales', 0) - item.get('returns', 0)
                    ordered[day][sku] += item.get('orders', 0)
            provisional.update(sold)
        # Published reports replace live statistics for the same day.
        for row in daily:
            if not row.get('reports') or not all(r.get('detail') for r in row['reports']):
                continue
            if any(not item.get('nmId') for item in row.get('items', [])):
                continue
            counts = Counter()
            for item in row.get('items', []):
                counts[str(item['nmId'])] += item['quantity']
            sold[row['day']] = counts
            provisional.discard(row['day'])
    else:
        daily = [row for row in daily if isinstance(row.get('accrual_rows'), list)]
        sales = add_financial_sales({'rows': [{'date': day} for day in days]}, daily)
        for row in sales['rows']:
            if row['sold_units'] is not None and not row['sales_partial']:
                sold[row['date']] = Counter()
        for row in sales['by_sku']:
            if row['date'] in sold:
                sold[row['date']][str(row['sku'])] += row['sold_units']
        if isinstance(activity.get('by_sku'), list):
            for row in activity.get('rows') or []:
                if row.get('ordered_units') is not None:
                    ordered[row['date']] = Counter()
            for row in activity['by_sku']:
                if row['date'] in ordered:
                    ordered[row['date']][str(row['sku'])] += row.get('ordered_units') or 0
            for row in activity.get('rows') or []:
                day = row['date']
                if day in ordered and sum(ordered[day].values()) != row.get('ordered_units'):
                    del ordered[day]
    for card in cards:
        sku = card['id'] if wb else card.get('sku')
        for key, series in [('sales', sold), ('orders', ordered)]:
            card[key] = [series[day][sku] if sku and day in series else None for day in days]
    return sorted(provisional.intersection(days))


def workspace(store, db, user):
    row = db.execute('SELECT revision,payload FROM catalog_links WHERE user_id=?', (user,)).fetchone()
    return (row[0], store._decode_payload(row[1])) if row else (0, {'groups': {}, 'names': {}})


@router.get('')
def read_catalog(request: Request, date_from: date, date_to: date):
    from . import main
    user = main.authenticated(request)['user_id']
    if not 0 <= (date_to-date_from).days < 366 or date_to >= datetime.now(MOSCOW_TZ).date():
        raise HTTPException(422, 'Выберите от 1 до 366 завершённых дней по Москве.')
    days = [str(date_from + timedelta(days=n)) for n in range((date_to-date_from).days+1)]
    store = main.store
    with store.db() as db:
        revision, data = workspace(store, db, user)
    # A linked listing may be temporarily absent from its account snapshot.
    sizes = Counter(data['groups'].values())
    accounts, products = [], []
    for account, scope, stocks, activity, cards in sources(store, main.public_accounts(user)):
        provisional = attach_series(store, scope, activity, days, cards)
        accounts.append({'id': account['id'], 'market': account['marketplace'],
                         'label': account['client_id'], 'updated': stocks.get('at'),
                         'provisional': provisional, 'warning': stocks.get('catalog_error')})
        for card in cards:
            group = data['groups'].get(card['key'], card['key'])
            card.update(group=group, title=data['names'].get(group), linked=sizes[group] > 1)
        products.extend(cards)
    return {'days': days, 'cards': products, 'accounts': accounts, 'revision': revision}


class Edit(BaseModel):
    revision: int = Field(ge=0)
    action: Literal['merge', 'detach', 'rename']
    key: str = Field(min_length=1, max_length=150)
    targets: list[str] = Field(default_factory=list, max_length=1)
    name: str = Field(default='', max_length=240)


@router.post('')
def change_group(body: Edit, request: Request):
    from . import main
    user = main.authenticated(request)['user_id']
    store = main.store
    known = {c['key'] for *_, cards in sources(store, main.public_accounts(user)) for c in cards}
    if not {body.key, *body.targets} <= known:
        raise HTTPException(404, 'Карточка недоступна. Обновите каталог.')
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        revision, data = workspace(store, db, user)
        if revision != body.revision:
            raise HTTPException(409, 'Каталог уже изменён. Обновите список и повторите действие.')
        groups, names = data['groups'], data['names']
        current = groups.get(body.key, body.key)
        name = body.name.strip()
        if body.action == 'detach':
            if body.key not in groups or list(groups.values()).count(current) < 2:
                raise HTTPException(409, 'Карточка уже самостоятельная.')
            del groups[body.key]
            if current not in groups.values():
                names.pop(current, None)
        elif not name:
            raise HTTPException(422, 'Укажите название товара.')
        elif body.action == 'rename':
            names[current] = name
        else:
            if not body.targets or body.targets[0] == body.key:
                raise HTTPException(422, 'Выберите вторую карточку.')
            other = groups.get(body.targets[0], body.targets[0])
            sizes = Counter(groups.values())
            if sizes[current] > 1 or sizes[other] > 1:
                raise HTTPException(409, 'Карточка уже связана. Сначала отвяжите её.')
            target = groups.get(body.key) or uuid4().hex
            from .product_documents import merge_details
            merge_details(store, db, user, data, target, (body.key, body.targets[0]))
            for key in (body.key, body.targets[0]):
                groups[key] = target
            for old in (current, other):
                if old != target and old not in known:
                    names.pop(old, None)
            names[target] = name
        db.execute('''INSERT INTO catalog_links(user_id,revision,payload) VALUES(?,?,?)
                      ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload''',
                   (user, revision+1, store._encode_payload(data)))
    return {'revision': revision+1}
