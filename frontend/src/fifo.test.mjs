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

import {priceReport,financeHistory} from './fifo-finance.mjs';
import {wbPeriodMetrics} from './wb-finance-metrics.mjs';
import {calculateDigitizationPeriodMetrics} from './digitization-comparison.mjs';

test('daily COGS consumes earlier sales before a subperiod, exact to a kopeck',()=>{
 const rows=[lot('01',3,100/3),lot('03',2,45)];
 const data=fifo(rows,[day('01',1,0),day('02',1,0),day('03',1,1)]);
 assert.deepEqual(data.daily.map(d=>d.cents),[3333,3334,7833]);
 assert.equal(data.daily[2].channels.WB+data.daily[2].channels.Ozon,7833);
 assert.deepEqual(data.daily[2].parts.map(p=>p.qty),[1,1]);
 const index=new Map([['1',{lots:rows,daily:data.daily}]]);
 const rpt={start:'03',end:'03',items:[{nmId:1,quantity:1}]};
 const wb=priceReport(index,'wb',rpt);
 const oz=priceReport(index,'ozon',{since:'03',to:'03',metrics:{sales_quantity:1},products:[{sku:1,sales_quantity:1}]},{1:{fulfillment:5}});
 assert.equal(Math.round((wb.total+oz.total)*100),8333);
 assert.ok(priceReport(index,'wb',{...rpt,items:[{nmId:1,quantity:8}]}).error);
 assert.ok(priceReport(new Map(),'wb',rpt).error);
});
test('opposing movements preserve channel totals and no new stock is created',()=>{
 const r=fifo([lot('01',4,53)],[day('01',1,1),day('02',-1,1),day('03',-1,0)]);
 assert.deepEqual(r.daily.map(d=>d.cents),[10600,0,-5300]);
 assert.deepEqual(r.daily[1].channels,{WB:-5300,Ozon:5300});
 assert.equal(r.balance,3);
});
test('financial reporting changes profit without overwriting manual prices',()=>{
 const inputs={loaded:true,values:{tax_rate:0,costs:{'1||':5}}};
 const report={start:'2026-01-01',end:'2026-01-01',items:[{nmId:1,quantity:1}],totals:{sales:100,payable:100},reports:[{detail:true}]};
 assert.equal(wbPeriodMetrics(report,inputs,30).values.profit,70);
 assert.equal(wbPeriodMetrics(report,inputs,null).values.profit,null);
 assert.equal(wbPeriodMetrics(report,inputs).values.profit,95);
 const oz={metrics:{sales_amount:100,sales_quantity:1},products:[{sku:1,sales_quantity:1}]};
 assert.equal(calculateDigitizationPeriodMetrics(oz,{},{taxRate:0},30).cleanProfit,70);
});
test('two accounts consume shared lots even if the report is for WB only',async()=>{
 const items=[{...lot('2026-01-01',2,30),product:'p'},{...lot('2026-01-02',4,40),product:'p'}];
 const get=async path=>path.includes('fifo-lots')?{items,revision:1}:{revision:1,accounts:[],days:['2026-01-01','2026-01-02'],products:[{id:'p',markets:['wb','ozon']}],cards:[
  {id:'1',account:'w',market:'wb',group:'p',sales:[0,1]},
  {sku:'2',account:'o',market:'ozon',group:'p',sales:[2,0]}]};
 const index=await financeHistory(get,'w','wb','2026-01-02');
 assert.equal(index.get('1').daily[1].channels.WB,4000);
});
test('corrections only replace matching sales days and preserve FIFO consumption',()=>{
 const lots=[lot('01',2,10),lot('03',3,20)];
 const {daily}=fifo(lots,[day('01',1,0),day('02',1,0),day('03',1,0)]);
 const index=new Map([['1',{lots,daily}]]);
 const rules=[{code:'1',start:'02',end:'02',cents:999}];
 const report={start:'01',end:'03',items:[{nmId:1,quantity:3}]};
 const value=priceReport(index,'wb',report,{},rules);
 assert.equal(value.total,39.99);
 assert.ok(value.adjusted.has('1'));
 assert.equal(priceReport(index,'wb',report).total,40);
 assert.equal(priceReport(index,'wb',{start:'03',end:'03',items:[{nmId:1,quantity:1}]},{},rules).total,20);
 assert.ok(priceReport(new Map(),'wb',report,{},rules).error);
 assert.equal(priceReport(new Map(),'wb',report,{},[{...rules[0],start:'01',end:'03'}]).total,29.97);
});
test('Ozon fulfillment remains separate from dated price',()=>{
 const lots=[lot('01',2,10)];
 const {daily}=fifo(lots,[day('01',0,2)]);
 const report={since:'01',to:'01',metrics:{sales_quantity:2},products:[{sku:1,sales_quantity:2}]};
 const value=priceReport(new Map([['1',{lots,daily}]]),'ozon',report,{1:{fulfillment:3}},[{code:'1',start:'01',end:'01',cents:1200}]);
 assert.equal(value.total,30);
});
