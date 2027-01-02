"""Explicit per-listing sales cost exceptions. Never modify receipts or quantities."""
from datetime import date, datetime
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .first_sale import context
from .legacy import MOSCOW_TZ

router = APIRouter(prefix='/api/accounts')
Market = Literal['wb', 'ozon']
path = '/{market}/{account_id}/fifo-overrides'


class Override(BaseModel):
    code: str = Field(pattern=r'^[0-9]{1,30}$')
    start: date
    end: date
    cents: int = Field(strict=True, ge=0, le=100_000_000_000)


def records(db, user, scope):
    rows = db.execute('SELECT id,code,start,end,cents FROM fifo_overrides '
                      'WHERE user_id=? AND scope=? ORDER BY start DESC', (user,scope))
    return [dict(id=i, code=c, start=a, end=b, cents=n) for i,c,a,b,n in rows]


@router.get(path)
def read(request: Request, market: Market, account_id: str):
    store,user,scope = context(request,market,account_id)
    with store.db() as db:
        return records(db,user,scope)


@router.post(path)
def add(request: Request, market: Market, account_id: str, body: Override):
    store,user,scope = context(request,market,account_id)
    if body.start > body.end or body.end >= datetime.now(MOSCOW_TZ).date():
        raise HTTPException(422,'Выберите завершённые дни в правильном порядке.')
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        if db.execute('SELECT 1 FROM fifo_overrides WHERE user_id=? AND scope=? '
                      'AND code=? AND start<=? AND end>=?',
                      (user,scope,body.code,str(body.end),str(body.start))).fetchone():
            raise HTTPException(409,'На эти даты уже есть корректировка. Отмените её или измените период.')
        db.execute('INSERT INTO fifo_overrides(id,user_id,scope,code,start,end,cents) '
                   'VALUES(?,?,?,?,?,?,?)',(uuid4().hex,user,scope,body.code,str(body.start),
                                             str(body.end),body.cents))
        return records(db,user,scope)


@router.delete(path+'/{key}')
def remove(request: Request, market: Market, account_id: str, key: str):
    store,user,scope = context(request,market,account_id)
    with store.db() as db:
        db.execute('DELETE FROM fifo_overrides WHERE user_id=? AND scope=? AND id=?',(user,scope,key))
        return records(db,user,scope)
