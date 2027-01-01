import test from 'node:test';
import assert from 'node:assert/strict';
import {receiptDraft, previewReceipt} from './receipt.mjs';

test('Разница считается до вычета брака, годные после него', () => {
  const cases = [[400,398,3,-2,395],[300,305,0,5,305],[750,750,10,0,740],[500,500,0,0,500],[540,540,2,0,538]];
  const rows = cases.map(([quantity,r,d]) => ({quantity, received:String(r), defective:String(d)}));
  const result = previewReceipt(rows);
  assert.equal(result.valid,true);
  assert.deepEqual(result.lines.map(row=>[row.difference,row.good]),cases.map(row=>row.slice(3)));
  assert.equal(result.good,2478);
});

test('Можно принять ноль, нельзя указать дробь или брак больше полученного', () => {
  for (const [received,defective] of [['','0'],['10',''],['3','4'],['1.5','0'],['0','-1'],['100000001','1']]) {
    const result = previewReceipt([{quantity:4,received,defective}]);
    assert.equal(result.valid,false);
    assert.equal(result.good,null);
  }
  assert.equal(previewReceipt([{quantity:4,received:'0',defective:'0'}]).good,0);
});

test('Старая поставка использует прошедшую дату прибытия и сохраняет фактический ноль', () => {
  const shipment = {data:{spbArrivalDate:'2026-02-01'},calculated:{products:[{id:'p',quantity:400}]}};
  assert.equal(receiptDraft(shipment,'2026-01-30').receivedOn,'');
  const draft = receiptDraft(shipment,'2026-02-03');
  assert.equal(draft.receivedOn,'2026-02-01');
  assert.equal(draft.rows[0].received,'400');
  shipment.receipt={receivedOn:'2026-02-02',lines:{p:{received:0,defective:0}}};
  const actual = receiptDraft(shipment,'2026-02-03');
  assert.equal(actual.receivedOn,'2026-02-02');
  assert.equal(actual.rows[0].received,'0');
});
