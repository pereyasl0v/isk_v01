import test from 'node:test';
import assert from 'node:assert/strict';
import {shortOrderNumber,historyDateParts} from './history-card.mjs';

test('shortens opaque WB and Ozon order identifiers without changing their source values',()=>{
 for(const source of ['e1.i6caa79c825e06748d6b3f77281084ec6.0.0','0131959509-0251-1']){
  const meaningful=source.replace(/\.\d+\.\d+$/,'');
  assert.equal(shortOrderNumber(source),source.slice(0,4)+'…'+meaningful.slice(-4));
  assert.equal(shortOrderNumber(source,true),'…'+meaningful.slice(-5));
 }
 assert.equal(shortOrderNumber(null),'—');
 assert.equal(shortOrderNumber('123'),'123');
});
test('mobile dates use Moscow for both explicit UTC and unzoned WB timestamps',()=>{
 assert.deepEqual(historyDateParts('2026-12-11T22:30:00Z'),{date:'12.12',time:'01:30'});
 assert.deepEqual(historyDateParts('2026-12-11T22:30:00'),{date:'11.12',time:'22:30'});
 assert.deepEqual(historyDateParts('2026-12-11T22:30:00+03:00'),{date:'11.12',time:'22:30'});
 assert.deepEqual(historyDateParts('bad'),{date:'—',time:'—'});
});
