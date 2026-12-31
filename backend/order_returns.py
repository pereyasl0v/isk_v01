"""Enrich the Ozon history view without changing raw postings or financial totals."""
from collections import Counter
from datetime import timedelta
import time

from .digitization import _bucket, _type_catalog, _number, COMMISSION_BUCKET
from .legacy import ApiError


def refresh_returns(store, client, api, today, progress):
    if not hasattr(api, '_returns_for_period'):
        return
    old = store.cache_get(client, 'history_returns', 'latest') or {}
    if time.time() - old.get('checked', 0) < (600 if old.get('failed') else 3600):
        return
    try:
        result = api._returns_for_period(today-timedelta(days=91), today, progress, include_items=True)
        data = {'items': result['decisions']}
    except (ApiError, ValueError, TypeError, KeyError, AttributeError):
        data = {**old, 'failed': True}
    store.cache_put(client, 'history_returns', 'latest', {**data, 'checked': time.time()})


def annotate_postings(postings, decisions, days):
    # The list also contains refused parcels. Only a sale or a financial
    # reversal can establish that a product actually reached the buyer.
    returned, refused, reversed_units, sales = Counter(), Counter(), Counter(), Counter()
    for item in decisions:
        key = (item['scheme'], item['number'], item['sku'])
        if all(key):
            (refused if item['refused'] else returned)[key] += item['quantity']
    for day in days:
        catalog = _type_catalog(day.get('accrual_types') or [])
        for row in day.get('accrual_rows') or []:
            key = (str(row.get('posting_number') or ''), str(row.get('sku') or ''))
            if not all(key):
                continue
            info = catalog.get(str(row.get('type_id')), {})
            name = row.get('type_name') or info.get('name') or ''
            if _bucket(name, info.get('description', '')) != COMMISSION_BUCKET:
                continue
            price = _number(row.get('seller_price'))
            if price:
                target = reversed_units if price < 0 or _number(row.get('amount')) > 0 else sales
                target[key] += abs(int(_number(row.get('quantity'))))
    for posting in postings:
        scheme, number = posting.get('scheme') or 'FBO', posting.get('number')
        status = str(posting.get('status') or '').lower()
        delivered = status in ('delivered', 'posting_delivered', 'posting_received')
        if not status:
            delivered = posting.get('substatus') in ('posting_delivered','posting_received')
        # A decision belongs to a posting/SKU, even when it spans several lines.
        offsets = Counter()
        for product in posting.get('products') or []:
            sku = str(product.get('sku') or '')
            key = (scheme, number, sku)
            quantity = int(product.get('quantity') or 0)
            offset = offsets[sku]
            offsets[sku] += quantity
            sold = sales[number, sku]
            verified = reversed_units[number, sku]
            if delivered or sold:
                verified = max(verified, returned[key])
            line_returns = min(quantity, max(0, verified - offset))
            line_sold = min(quantity, max(0, sold - offset))
            line_refused = min(quantity - line_returns, refused[key])
            refused[key] -= line_refused
            if line_sold:
                product['sold_quantity'] = line_sold
            if line_returns:
                product['returned_quantity'] = line_returns
            if line_refused:
                product['refused_quantity'] = line_refused
