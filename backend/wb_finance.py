"""Durable daily WB finance facts; API fills gaps, SQLite serves all reads."""
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
from time import time

from .digitization_cache import manual_digitization_latest_day, requested_days
from .legacy import MOSCOW_TZ
from .wb_analytics import rubles


def scope(account_id):
    return 'wb:' + account_id


def status(store, account_id):
    return store.cache_get(scope(account_id), 'wb_finance_sync', 'state') or {}


def record_failure(store, account_id, exc):
    # Persist the backoff across page reloads, workers and container restarts.
    store.cache_put(scope(account_id), 'wb_finance_sync', 'state', {
        'error': str(exc), 'retry_at': time() + max(600, getattr(exc, 'retry_after', 0)),
    })


def migrate_snapshot(store, account_id):
    old = store.latest(scope(account_id), 'wb_finance') or {}
    days = old.get('days') or {}
    if not days:
        return
    existing = {r['day'] for r in store.digitization_days_between(scope(account_id), min(days), max(days))}
    rows = [(day, {**data, 'published': bool(data.get('reports')), 'checked_on': old.get('at', '')[:10]})
            for day, data in days.items() if day not in existing
            and day < datetime.now(MOSCOW_TZ).date().isoformat()]
    if rows:
        store.save_digitization_days(scope(account_id), rows)


def combine(rows):
    totals = defaultdict(Decimal)
    items = defaultdict(int)
    reports = {}
    for row in rows:
        for key, amount in row.get('totals', {}).items():
            totals[key] += Decimal(str(amount))
        for report in row.get('reports', []):
            reports[report['id']] = report
        for item in row.get('items', []):
            items[(item['nmId'], item['article'], item['size'], item['barcode'])] += item['quantity']
    return {
        'totals': {key: rubles(totals[key]) for key in ('sales','for_pay','delivery','storage','processing','payable')},
        'reports': sorted(reports.values(), key=lambda row: (row['start'], row['id'])),
        'items': [dict(zip(('nmId','article','size','barcode'), key), quantity=count)
                  for key, count in sorted(items.items()) if count],
    }


def read_finance(store, account_id, first, last, now=None):
    now = now or datetime.now(MOSCOW_TZ)
    migrate_snapshot(store, account_id)
    effective_last = min(last, now.date() - timedelta(days=1))
    eligible_last = min(effective_last, manual_digitization_latest_day(now))
    rows = store.digitization_days_between(scope(account_id), first, effective_last)
    present = {row['day'] for row in rows}
    wanted = requested_days(first, effective_last)
    missing = [day for day in wanted if day not in present]
    state = status(store, account_id)
    return {
        **combine(rows), 'days': {row['day']: row for row in rows},
        'start': str(first), 'end': str(effective_last), 'requested_end': str(last),
        'at': max((row['at'] for row in rows), default=None),
        'current_day_excluded': last > effective_last,
        'cache': {'source': 'sqlite-daily', 'hit': not missing, 'missing_days': missing,
                  'eligible_missing_days': [d for d in missing if d <= str(eligible_last)],
                  'pending_days': [r['day'] for r in rows if not r.get('published')],
                  'available_days': len(rows), 'requested_days': len(wanted),
                  'complete': not missing and bool(wanted), **state},
    }


def due_days(store, account_id, first, last, now=None):
    now = now or datetime.now(MOSCOW_TZ)
    last = min(last, manual_digitization_latest_day(now))
    rows = store.digitization_days_between(scope(account_id), first, last)
    present = {row['day']: row for row in rows}
    return [day for day in requested_days(first, last) if day not in present or (
        not present[day].get('published') and day >= str(now.date()-timedelta(days=14))
        and present[day].get('checked_on') != str(now.date()))]


def groups(days):
    """Request only contiguous missing days, never already completed history."""
    first = last = None
    for value in sorted(days):
        day = date.fromisoformat(value)
        if last is not None and (day != last + timedelta(days=1) or (day-first).days >= 90):
            yield first, last
            first = None
        if first is None:
            first = day
        last = day
    if first is not None:
        yield first, last


def sync_finance(store, account_id, api, first, last, now=None, targets=None):
    now = now or datetime.now(MOSCOW_TZ)
    migrate_snapshot(store, account_id)
    if status(store, account_id).get('retry_at', 0) > time():
        return
    due = due_days(store, account_id, first, last, now)
    if targets is not None:
        due = [day for day in due if day in targets]
    for start, end in groups(due):
        # Save each completed group immediately; an error in the next group
        # must not discard successfully loaded history.
        data = api.finance(start, end)
        rows = []
        for day in requested_days(start, end):
            payload = data['days'].get(day) or combine([])
            reports = payload.get('reports', [])
            rows.append((day, {**payload, 'published': bool(reports) and all(r['detail'] for r in reports),
                               'checked_on': str(now.date())}))
        store.save_digitization_days(scope(account_id), rows)
    store.cache_delete(scope(account_id), 'wb_finance_sync', 'state')


def schedule(store, encryption_key, now):
    """08:00 MSK: yesterday plus recently requested, unpublished daily reports."""
    if not encryption_key or now.hour < 8:
        return
    from .security import decrypt_wb_token
    from .wb_analytics import jobs
    for account in store.connected_wb_accounts():
        account_id = account['id']
        last = now.date() - timedelta(days=1)
        first = last - timedelta(days=13)
        migrate_snapshot(store, account_id)
        rows = store.digitization_days_between(scope(account_id), first, last)
        # Do not backfill unrequested history on a scheduler tick.
        targets = {str(last)} | {r['day'] for r in rows if not r.get('published')}
        due = set(due_days(store, account_id, first, last, now)) & targets
        if not due or status(store, account_id).get('retry_at', 0) > time() or not jobs.begin(account_id):
            continue
        if not store.claim_wb_finance_morning(account_id, now.date()):
            with jobs.lock:
                jobs.status[account_id] = {'running': False}
            continue
        try:
            token = decrypt_wb_token(account['api_token_ciphertext'], encryption_key)
        except (ValueError, TypeError):
            with jobs.lock:
                jobs.status[account_id] = {'running': False, 'error': 'Обновите API-токен кабинета Wildberries.'}
            continue
        # Separate thread: slow WB pagination must not delay Ozon's scheduler.
        import threading
        threading.Thread(target=jobs.run, args=(store,account_id,token,'finance',
                         date.fromisoformat(min(due)),last,False,sorted(due)), daemon=True).start()
