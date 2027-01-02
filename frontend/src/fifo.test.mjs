import test from 'node:test';
import assert from 'node:assert/strict';
import {fifo,loadLedger} from './fifo.mjs';
import {closedRange} from './catalog.mjs';

const lot=(receivedOn,good,costPerUnit)=>({receivedOn,actual:{good,costPerUnit}});
const day=(day,WB,Ozon)=>({day,sales:{WB,Ozon}});
test('FIFO uses both marketplaces and splits the crossing day',()=>{
 const r=fifo([lot('01',900,10),lot('03',750,20)],
  [day('01',400,0),day('02',0,300),day('03',250,0),day('04',-1,0)]);
 assert.deepEqual(r.lots.map(l=>l.remaining),[0,701]);
 assert.deepEqual(r.lots.map(l=>l.events.map(e=>e.qty)),[[400,300,200],[50,-1]]);
 assert.equal(r.value,14020);
 assert.equal(r.current,20);
});
test('rollback spans lots and restores the FIFO price',()=>{
 const r=fifo([lot('01',3,20),lot('02',2,30)],[day('02',3,2),day('03',-3,0)]);
 assert.equal(r.current,20);
 assert.equal(r.value,80);
});
test('never borrow from later receipts or create stock from unmatched returns',()=>{
 assert.throws(()=>fifo([lot('02',2,3)],[day('01',1,0)]),/Расхождение/);
 assert.throws(()=>fifo([lot('01',2,3)],[day('01',-1,0)]),/Расхождение/);
});
test('uses actual good units, ignores transit, orders and unrelated cards, indicates missing days',async()=>{
 const end=closedRange(1).to;
 const r=await loadLedger(async path=>path.includes('purchases')?
 {items:[lot(end,4,25),lot(end,0,null),{actual:null}]}:
 {products:[{id:'p',markets:['wb','ozon']}],accounts:[],days:[end],
 cards:[{market:'wb',group:'p',sales:[null]},{market:'ozon',group:'p',orders:[7],sales:[1]},
 {market:'ozon',group:'other',sales:[100]}]},'p');
 assert.deepEqual(r.missing,{WB:1});
 assert.equal(r.value,75);
 assert.equal(r.lots.length,1);
});
