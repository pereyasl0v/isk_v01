"""Current warehouse movements. No changes to order, stock or FIFO balances."""
from collections import Counter, defaultdict

from .wildberries import SUPPLIES_API


def wb_pending(fetch):
    """Only physical shipments at the gate or in acceptance, less accepted units."""
    url = SUPPLIES_API + '/api/v1/supplies'
    category = 'Поставки (FBW)'
    pending = Counter()
    seen = set()
    offset = 0
    while True:
        batch = fetch(url+'?limit=1000&offset='+str(offset), category,
                      body={'statusIDs': [4, 6]}, interval=2)
        for supply in batch:
            if supply['statusID'] not in (4, 6) or supply.get('preorderID') == 0:
                continue
            sid = int(supply['supplyID'])
            if sid in seen or sid <= 0:
                raise ValueError('Некорректная страница поставок WB')
            seen.add(sid)
            start = 0
            while True:
                goods = fetch(f'{url}/{sid}/goods', category,
                              params={'limit': 1000, 'offset': start}, interval=2)
                if not goods and start == 0:
                    raise ValueError('Пустой состав поставки WB')
                for item in goods:
                    code = str(int(item['nmID']))
                    count = int(item['quantity'])
                    accepted = int(item.get('acceptedQuantity', 0) if supply['statusID']==6
                                   else item['acceptedQuantity'])
                    if min(count, accepted) < 0:
                        raise ValueError('Некорректное количество WB')
                    pending[code] += max(0, count - accepted)
                if len(goods) < 1000:
                    break
                start += len(goods)
        if len(batch) < 1000:
            return dict(pending)
        offset += len(batch)


def movement_index(rows, wb):
    index = defaultdict(list)
    for row in rows or []:
        if wb and row.get('model') == 'FBS':
            continue
        index[str(row['nmId' if wb else 'sku'])].append(row)
    return index


def movement(rows, wb, sku, pending):
    def total(field):
        if not rows or any(row.get(field) is None for row in rows):
            return None
        return sum(int(row[field]) for row in rows)

    return dict(toBuyer=total('to_client' if wb else 'outbound_pending_delivery'),
                fromBuyer=total('from_client' if wb else 'return_from_customer_stock_count'),
                transit=(pending.get(sku, 0) if pending is not None else None) if wb
                else total('transit_stock_count'))
