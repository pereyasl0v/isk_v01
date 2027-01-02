"""Per-cabinet first sale. Suggestions never change coverage until confirmed."""
from datetime import date, datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .digitization import summarize
from .legacy import MOSCOW_TZ

router = APIRouter(prefix='/api/accounts')


def suggest(store, scope):
    wb = scope.startswith('wb:')
    today = str(datetime.now(MOSCOW_TZ).date())
    candidate = None
    if wb:
        activity = store.latest(scope, 'wb_activity') or {}
        candidate = min((item['date'] for item in activity.get('by_item') or []
                         if item.get('date') and item['date'] <= today and (item.get('sales') or 0) > 0),
                        default=None)
    # Stream in chronological order, stop as soon as we have evidence.
    with store.db() as db:
        for day, raw in db.execute(
                'SELECT day,payload FROM digitization_days WHERE client=? AND day<=? ORDER BY day',
                (scope, candidate or today)):
            try:
                row = store._decode_payload(raw)
                if wb:
                    found = any(item['quantity'] > 0 for item in row.get('items') or [])
                else:
                    metrics = summarize({**row, 'day': day})['metrics']
                    # Net sales may be zero on a day with both purchases and returns.
                    found = metrics['sales_quantity'] + metrics['returns_quantity'] > 0
            except (KeyError, TypeError, ValueError):
                continue
            if found:
                return day
    return candidate


def context(request, market, account_id):
    from . import main
    user = main.authenticated(request)['user_id']
    if not any(a['id'] == account_id and a['marketplace'] == market and a['connected']
               for a in main.public_accounts(user)):
        raise HTTPException(404, 'Кабинет не найден.')
    scope = ('wb:' if market == 'wb' else 'account:') + account_id
    return main.store, user, scope


def confirmed_dates(db, user):
    return dict(db.execute('SELECT scope,day FROM first_sales WHERE user_id=?', (user,)))


@router.get('/{market}/{account_id}/first-sale')
def read_date(request: Request, market: Literal['wb','ozon'], account_id: str):
    store, user, scope = context(request, market, account_id)
    with store.db() as db:
        confirmed = confirmed_dates(db, user).get(scope)
    return dict(confirmed=confirmed, suggested=suggest(store, scope), today=str(datetime.now(MOSCOW_TZ).date()))


class Change(BaseModel):
    day: date | None


@router.put('/{market}/{account_id}/first-sale')
def save_date(request: Request, market: Literal['wb','ozon'], account_id: str, body: Change):
    store, user, scope = context(request, market, account_id)
    today = datetime.now(MOSCOW_TZ).date()
    if body.day and body.day > today:
        raise HTTPException(422, 'Дата первой продажи не может быть в будущем.')
    suggested = suggest(store, scope)
    if body.day and suggested and str(body.day) > suggested:
        raise HTTPException(422, 'В истории уже есть продажа за '+date.fromisoformat(suggested).strftime('%d.%m.%Y'))
    with store.db() as db:
        if body.day is None:
            db.execute('DELETE FROM first_sales WHERE user_id=? AND scope=?', (user, scope))
        else:
            db.execute('INSERT INTO first_sales(user_id,scope,day) VALUES(?,?,?) '
                       'ON CONFLICT(user_id,scope) DO UPDATE SET day=excluded.day',
                       (user, scope, str(body.day)))
    return dict(confirmed=body.day, suggested=suggested, today=str(today))
