"""Read-only FBS tracking, kept separate from aggregate warehouse transit."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta

from .legacy import MOSCOW_TZ

URL = 'https://marketplace-api.wildberries.ru/api/v3/orders'


def stages(fetch, first, articles=None):
    cursor = 0
    tasks = {}
    while True:
        page = fetch(URL, 'Маркетплейс', dict, interval=1,
                     params={'limit': 1000, 'next': cursor, 'dateFrom': int(first.timestamp())})
        if not page['orders']:
            break
        for task in page['orders']:
            if task.get('rid'):
                tasks[int(task['id'])] = str(task['rid'])
                if articles is not None and task.get('nmId'):
                    articles[str(task['rid'])] = str(task['nmId'])
        after = int(page['next'])
        if after <= cursor:
            raise ValueError('WB повторил страницу сборочных заданий')
        cursor = after
    ids = list(tasks)
    result = {}
    for i in range(0, len(ids), 1000):
        response = fetch(URL+'/status', 'Маркетплейс', dict, interval=1,
                         body={'orders': ids[i:i+1000]})
        for item in response['orders']:
            rid = tasks[int(item['id'])]
            status = item.get('wbStatus')
            if status in ('sorted','ready_for_pickup'):
                result[rid] = 'pickup' if status == 'ready_for_pickup' else 'accepted'
            elif status in ('sold','canceled','canceled_by_client','declined_by_client',
                            'defect','canceled_by_missed_call') or item.get('supplierStatus')=='cancel':
                result[rid] = 'closed'
            elif status == 'waiting' and item.get('supplierStatus') in ('new','confirm','complete'):
                result[rid] = 'pending'
    return result


def start_day():
    return datetime.now(MOSCOW_TZ).replace(hour=0,minute=0,second=0,microsecond=0)-timedelta(days=29)


def active_orders(activity, statuses, first):
    if not isinstance(activity.get('history_orders'),list):
        return None
    sales = {s['order_id']:s['status'] for s in activity.get('history_sales') or []}
    by_product = defaultdict(Counter)
    orders = {r['id']:r for r in activity['history_orders']}
    for rid,row in orders.items():
        if row.get('model')!='FBS' or row['date'][:10]<first or row.get('cancelled'):
            continue
        if (row.get('status') or sales.get(rid,'ordered'))!='ordered':
            continue
        stage = (statuses or {}).get(rid,'unknown')
        if stage!='closed':
            by_product[str(row['sku'])][stage] += int(row.get('quantity',1))
    return by_product
