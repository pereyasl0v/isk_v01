"""One editable receipt per purchase shipment. Preserve the original costing."""
from datetime import date, datetime

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .legacy import MOSCOW_TZ

router = APIRouter()


class Counts(BaseModel):
    received: int = Field(strict=True, ge=0, le=100_000_000)
    defective: int = Field(strict=True, ge=0, le=100_000_000)


class Receipt(BaseModel):
    receivedOn: str = Field(pattern=r'^\d{4}-\d{2}-\d{2}$')
    lines: dict[str, Counts] = Field(min_length=1, max_length=100)


class ReceiptChange(BaseModel):
    revision: int = Field(ge=0, strict=True)
    receipt: Receipt | None


def calculate_receipt(snapshot, received_on, counts):
    try:
        day = date.fromisoformat(received_on)
    except ValueError:
        raise ValueError('Укажите корректную дату приёмки.') from None
    data = snapshot['data']
    if day > datetime.now(MOSCOW_TZ).date():
        raise ValueError('Дата приёмки не может быть в будущем.')
    if received_on < (data.get('southGatesArrivalDate') or data.get('departureDate') or ''):
        raise ValueError('Приёмка не может быть раньше отправки или прибытия в пункт назначения.')

    products = snapshot['calculated']['products']
    if len(products) != len(counts) or {row['id'] for row in products} != counts.keys():
        raise ValueError('Количество нужно указать для каждой позиции поставки.')
    lines = {}
    discrepancies = False
    for row in products:
        key = row['id']
        received = counts[key]['received']
        defective = counts[key]['defective']
        good = received - defective
        if good < 0:
            raise ValueError(f'«{row["name"]}» — брак превышает полученное количество.')
        difference = received - row['quantity']
        if difference or defective:
            discrepancies = True
        cost = row[data['selectedRoute']]['totalRub']
        lines[key] = dict(received=received, defective=defective, difference=difference,
                          good=good, costPerUnit=cost / good if good else None)
    return dict(receivedOn=received_on, lines=lines,
                status='discrepancy' if discrepancies else 'accepted',
                good=sum(line['good'] for line in lines.values()),
                defective=sum(line['defective'] for line in lines.values()))


def preserve_receipt(previous, updated):
    """Changing freight/price keeps the physical counts and updates unit costs."""
    updated['revision'] = previous.get('revision', 0) + 1
    receipt = previous.get('receipt')
    if not receipt:
        return
    if previous.get('catalogLinks') != updated.get('catalogLinks'):
        raise ValueError('Чтобы изменить состав поставки, сначала отмените её приёмку.')
    updated['receipt'] = calculate_receipt(updated, receipt['receivedOn'], receipt['lines'])


@router.put('/api/purchase-shipments/{shipment_id}/receipt')
def save_receipt(shipment_id: str, body: ReceiptChange, request: Request):
    from . import main
    from .purchase_catalog import linked_data
    user = main.authenticated(request)['user_id']
    store = main.store
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT name,created_at,payload FROM purchase_shipments WHERE user_id=? AND id=?',
                         (user, shipment_id)).fetchone()
        if not row:
            raise HTTPException(404, 'Поставка не найдена.')
        snapshot = store._decode_payload(row[2])
        if body.revision != snapshot.get('revision', 0):
            raise HTTPException(409, 'Поставка изменилась. Откройте приёмку заново.')
        if body.receipt is None:
            snapshot.pop('receipt', None)
        else:
            receipt = body.receipt
            try:
                snapshot['receipt'] = calculate_receipt(snapshot, receipt.receivedOn,
                    {key: counts.model_dump() for key, counts in receipt.lines.items()})
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from None
        snapshot['revision'] = body.revision + 1
        db.execute('UPDATE purchase_shipments SET payload=? WHERE user_id=? AND id=?',
                   (store._encode_payload(snapshot), user, shipment_id))
    return {**snapshot, 'id': shipment_id, 'name': row[0], 'created_at': row[1], 'data': linked_data(snapshot)}
