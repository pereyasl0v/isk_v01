import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ozonHistoryRows,postingStatusGroup,shipmentStatusSummary} from './shipment-status-summary.mjs';
import {postingsInChartWindow,salesChartWindow} from './sales-chart-range.mjs';

test('group Ozon delivery, received and cancelled statuses without counting pending as delivered',()=>{
 assert.equal(postingStatusGroup({status:'delivering',substatus:'posting_on_way_to_city'}),'delivering');
 assert.equal(postingStatusGroup({status:'delivered',substatus:'posting_received'}),'delivered');
 assert.equal(postingStatusGroup({status:'cancelled'}),'cancelled');
 assert.equal(postingStatusGroup({status:'canceled'}),'cancelled');
 assert.equal(postingStatusGroup({status:'awaiting_packaging',substatus:'posting_created'}),'delivering');
 assert.equal(postingStatusGroup({status:'awaiting_deliver'}),'delivering');
 assert.equal(postingStatusGroup({substatus:'posting_received'}),'delivered');
 assert.equal(postingStatusGroup({substatus:'posting_on_way_to_city'}),'delivering');
 assert.equal(postingStatusGroup({status:'unknown'}),'delivering');
});

test('mini chart counts statuses and expanded diagram accounts for every unit',()=>{
 const summary=shipmentStatusSummary([
  {status:'delivering'},{status:'delivering'},
  {status:'delivered'},{status:'cancelled'},
  {status:'awaiting_packaging'},{status:'awaiting_deliver'}
 ].map(row=>({...row,products:[{quantity:1}]})));
 assert.equal(summary.total,6);
 assert.deepEqual(summary.preview.map(({key,count})=>[key,count]),[
  ['delivering',4],['delivered',1],['returned',0],['cancelled',1]
 ]);
 assert.equal(summary.items[3].count,1);
 assert.ok(Math.abs(summary.items.reduce((sum,item)=>sum+item.percentage,0)-100)<1e-8);
 assert.match(summary.gradient,/conic-gradient/);
 const empty=shipmentStatusSummary([]);
 assert.equal(empty.total,0);
 assert.ok(empty.items.every(item=>item.percentage===0));
 assert.equal(empty.gradient,'#e7ece9');
});

test('status summary reflects the same selected Moscow days as the orders chart',()=>{
 const now=new Date('2026-11-24T18:00:00Z');
 const postings=[
  {status:'delivered',created_at:'2026-11-15T12:00:00Z'},
  {status:'delivering',created_at:'2026-11-20T12:00:00Z'},
  {status:'cancelled',created_at:'2026-11-24T12:00:00Z'},
  {status:'awaiting_packaging',created_at:'2026-11-24T12:00:00Z'}
 ].map(row=>({...row,products:[{quantity:1}]}));
 const week=shipmentStatusSummary(postingsInChartWindow(postings,salesChartWindow([],7,now)));
 const fortnight=shipmentStatusSummary(postingsInChartWindow(postings,salesChartWindow([],14,now)));
 assert.deepEqual(week.items.map(x=>x.count),[2,0,0,1]);
 assert.deepEqual(fortnight.items.map(x=>x.count),[2,1,0,1]);
});


test('shipment count and item quantities are distinct, including cancelled items',()=>{
 const summary=shipmentStatusSummary([
  {status:'delivered',products:[{sku:'1',quantity:2}]},
  {status:'cancelled',products:[{sku:'2',quantity:1}]}
 ]);
 assert.equal(summary.total,3);
 assert.equal(summary.units,3);
 assert.equal(summary.cancelledPostings,1);
 assert.equal(summary.cancelledUnits,1);
 assert.equal(summary.items.find(item=>item.key==='delivered').count,2);
 const empty=shipmentStatusSummary([]);
 assert.equal(empty.units,0);
 assert.equal(empty.cancelledUnits,0);
});

test('selected-SKU shipments count only matched units, not the entire bundle',()=>{
 const summary=shipmentStatusSummary([
  {status:'cancelled',products:[{sku:'100',quantity:1}]},
  {status:'delivered',products:[{sku:'100',quantity:2}]}
 ]);
 assert.deepEqual({total:summary.total,units:summary.units,cancelled:summary.cancelledUnits},
  {total:3,units:3,cancelled:1});
});


test('history removes stray brace and duplicate counts, shows page-only footer and keeps navigation',()=>{
 const code=readFileSync(new URL('./main.jsx',import.meta.url),'utf8');
 const history=code.split('function History({')[1]?.split('function LoginScreen(')[0];
 assert.ok(history);
 assert.doesNotMatch(history,/history-quantity-summary|history-cancelled-units/);
 assert.doesNotMatch(history,/<h3>История отправлений Ozon<\/h3>\s*\}/);
 assert.match(readFileSync(new URL('./MarketplaceHistory.jsx',import.meta.url),'utf8'),/showPaginationSummary="pages"/);
 assert.match(code,/showPaginationSummary==='pages'\?<span aria-live="polite">Страница \{safe\+1\} из \{pages\}<\/span>/);
 assert.match(code,/showPaginationSummary&&<span>\{num\(rows.length\)\} строк/);
 assert.match(code,/onClick=\{\(\)=>setPage\(safe-1\)\}>Назад/);
 assert.match(code,/onClick=\{\(\)=>setPage\(safe\+1\)\}>Далее/);
 assert.match(code,/Promise\.all\(\[api\('\/sales'\),api\('\/history'\)\]\)/);
});

import {wbOrderHistory,wbHistorySummary,wbOrderDate} from './wb-order-history.mjs';

test('WB history counts distinct order positions with actual statuses and filters by creation date/product',()=>{
 const order=(id,sku='10')=>({id,sku,number:'Заказ '+id,date:'2026-12-05T12:00:00',model:'FBW',quantity:1,article:'Товар'});
 const activity={history_orders:[order('a'),order('b'),{...order('c'),cancelled:true},order('d'),order('e','20'),{...order('old'),date:'2026-11-30T00:00:00'}],
  history_sales:[{order_id:'b',status:'sold'},{order_id:'d',status:'returned'}]};
 const rows=wbOrderHistory(activity,{from:'2026-12-01',to:'2026-12-07'},'10',{'10':'Заколка'});
 assert.equal(rows.length,4);
 assert.equal(rows.find(row=>row.id==='a').status,'ordered');
 assert.equal(rows.find(row=>row.id==='b').status,'sold');
 assert.equal(rows.find(row=>row.id==='c').status,'cancelled');
 assert.equal(rows.find(row=>row.id==='d').status,'returned');
 assert.ok(rows.every(row=>row.items==='Заколка'&&row.units===1));
 const [pair]=wbOrderHistory({history_orders:[{...order('pair'),quantity:2,size:'M'}]},
  {from:'2026-12-01',to:'2026-12-07'},'10',{'10':'Заколка'});
 assert.equal(pair.items,'Заколка (размер M) × 2');
 assert.equal(pair.units,2);
 const summary=shipmentStatusSummary(rows,wbHistorySummary);
 assert.equal(summary.total,4);
 assert.deepEqual(summary.items.map(row=>row.count),[1,1,1,1]);
 assert.equal(summary.items.reduce((sum,row)=>sum+row.percentage,0),100);
 assert.equal(summary.units,4);
 assert.equal(wbOrderHistory(activity,{from:'2026-12-06',to:'2026-12-07'}).length,0);
 assert.deepEqual(wbOrderHistory(null,{from:'2026-12-01',to:'2026-12-07'}),[]);
});

test('WB history dates without an offset are interpreted as Moscow time, including fractions',()=>{
 assert.match(wbOrderDate('2026-12-05T12:30:45'),/12:30:45/);
 assert.match(wbOrderDate('2026-12-05T12:30:45.123'),/12:30:45/);
 assert.match(wbOrderDate('2026-12-05T09:30:45Z'),/12:30:45/);
 assert.equal(wbOrderDate('invalid'),'—');
});

test('five delivered, two returned: both filters and the chart agree',()=>{
 const raw=[{number:'A',status:'delivered',products:[{sku:'a',quantity:5,returned_quantity:2,sold_quantity:5}]}];
 const rows=ozonHistoryRows(raw);
 assert.deepEqual(rows.map(r=>[r.number,r.status,r.units]),[['A','delivered',3],['A','returned',2]]);
 assert.notEqual(rows[0].id,rows[1].id);
 for(const input of [rows,raw]){
  const summary=shipmentStatusSummary(input);
  assert.equal(summary.total,5);
  assert.deepEqual(summary.preview.map(x=>x.count),[0,3,2,0]);
  assert.deepEqual(summary.items.map(x=>x.percentage),[0,60,40,0]);
  assert.deepEqual(summary.preview.map(x=>x.label),wbHistorySummary.types.map(x=>x.label));
 }
 assert.equal(raw[0].products[0].quantity,5);
});

test('mixed SKUs, partial refusal and missing quantities',()=>{
 const products=[{sku:'a',quantity:2,returned_quantity:1},{sku:'b',quantity:4,refused_quantity:1}];
 const counts=products=>shipmentStatusSummary([{status:'delivered',products}]).items.map(x=>x.count);
 assert.deepEqual(counts(products),[0,4,1,1]);
 assert.deepEqual(counts([products[1]]),[0,3,0,1]);
 assert.deepEqual(counts([{quantity:2,returned_quantity:3,refused_quantity:1},{},{quantity:-1}]),[0,0,2,0]);
 assert.deepEqual(shipmentStatusSummary([{status:'delivering',products:[{quantity:5,sold_quantity:3,returned_quantity:1}]}]).items.map(x=>x.count),[2,2,1,0]);
});

test('WB weights rows by units',()=>{
 const summary=shipmentStatusSummary([{status:'sold',products:[{quantity:3}]},{status:'returned',products:[{quantity:2}]}],wbHistorySummary);
 assert.deepEqual(summary.items.map(x=>x.count),[0,3,2,0]);
});
