export const receiptStatus = {
  transit: 'В пути',
  accepted: 'Принята',
  discrepancy: 'Принята с расхождениями',
};

export const moscowToday = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Moscow'}).format(new Date());
export const displayDate = iso => iso.split('-').reverse().join('.');
export const fmtUnits = value => value == null ? '—' : value.toLocaleString('ru-RU');

export function receiptDraft(shipment, today) {
  const {receipt, data, calculated} = shipment;
  const arrival = data.spbArrivalDate;
  return {
    receivedOn: receipt?.receivedOn || (arrival && arrival <= today ? arrival : ''),
    rows: calculated.products.map(({id, name, article, quantity}) => {
      const actual = receipt?.lines[id];
      return {id, name, article, quantity, received:String(actual?.received ?? quantity), defective:String(actual?.defective ?? 0)};
    }),
  };
}

function units(value) {
  return /^\d+$/.test(value) && Number(value) <= 100000000 ? Number(value) : null;
}

export function previewReceipt(rows) {
  const lines = rows.map(row => {
    const received = units(row.received);
    const defective = units(row.defective);
    const excess = received != null && defective != null && defective > received;
    const valid = !excess && received != null && defective != null;
    return {...row, excess, valid, difference: received == null ? null : received - row.quantity,
      good: valid ? received - defective : null};
  });
  const valid = lines.every(row => row.valid);
  return {lines, valid, good:valid ? lines.reduce((total,row) => total + row.good,0) : null};
}
