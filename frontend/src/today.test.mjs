import test from 'node:test';
import assert from 'node:assert/strict';
import {todayReport,dailySummary,yesterday} from './today.mjs';
import {accountFinance,itemFinance} from './product-finance.mjs';

const day='2025-01-01';
const range='?date_from='+day+'&date_to='+day;
const product='товар 1&2';
const catalog={days:[day],revision:1,accounts:[{id:'one',market:'wb'},{id:'two',market:'ozon'}],
 products:[{id:product,name:'Щипцы',markets:['wb','ozon']}],
 cards:[{account:'one',market:'wb',id:'11',sales:[2],group:product},
 {account:'two',market:'ozon',id:'22',sku:'77',sales:[1],group:product}]};
const wb={report:{start:day,end:day,reports:[{start:day,detail:true}],
 items:[{nmId:'11',quantity:1},{nmId:'11',quantity:1}],totals:{sales:100,payable:48}},
 rows:{11:{gross:10000,delivery:5200}},unassigned:{},rate:6};
const ozon={report:{since:day,to:day,products:[{sku:'77',sales_quantity:1}],
 metrics:{sales_quantity:1,realization:200,sales_amount:200,logistics:15}},
 rows:{77:{gross:20000,delivery:1500}},costs:{77:{fulfillment:2}},unassigned:{}};

async function load(changes={}){
 const responses={
  ['/catalog'+range]:catalog,
  '/catalog/fifo-lots':{revision:1,items:[{product,receivedOn:day,actual:{good:3,costPerUnit:30}}]},
  ['/catalog/finance/wb/one'+range]:wb,
  ['/catalog/finance/ozon/two'+range]:ozon,
  '/accounts/wb/one/fifo-overrides':[],
  '/accounts/ozon/two/fifo-overrides':[],...changes};
 const calls=new Set();
 const report=await todayReport(async path=>{
  assert.ok(path in responses,path);
  assert.ok(!calls.has(path),path);calls.add(path);
  return responses[path];
 },day);
 return report;
}

test('yesterday is a closed Moscow day across a new year',()=>{
 assert.equal(yesterday(new Date('2026-12-31T20:59:59Z')),'2026-12-30');
 assert.equal(yesterday(new Date('2026-12-31T21:00:00Z')),'2026-12-31');
});

test('one shared queue, one losing listing even when total is positive, clickable finance date',async()=>{
 const report=await load();
 assert.equal(report.complete,true);
 assert.equal(report.profit,12300);
 assert.equal(report.losses.length,1);
 const [loss]=report.losses;
 assert.equal(loss.name,'Щипцы');
 assert.equal(loss.market,'wb');
 assert.equal(loss.units,2);
 assert.equal(loss.profit,-1800);
 assert.equal(loss.perUnit,-900);
 const url=new URL(loss.url,'https://example.com');
 assert.equal(url.searchParams.get('day'),day);
 assert.equal(url.searchParams.get('tab'),'finance');
 assert.equal(url.searchParams.get('product'),product);
});
test('date overrides, missing reports and genuine zero stay distinct',async()=>{
 const fixed=await load({'/accounts/wb/one/fifo-overrides':[{code:'11',start:day,end:day,cents:2100}]});
 assert.equal(fixed.losses.length,0);
 assert.equal(fixed.accounts.find(a=>a.market==='wb').profit,0);
 const waiting=await load({['/catalog/finance/ozon/two'+range]:{missing:1}});
 assert.equal(waiting.complete,false);
 assert.equal(waiting.profit,null);
 assert.equal(waiting.losses[0].market,'wb');
 assert.equal(dailySummary([]).profit,null);
});
test('negative day with expenses and no sales does not trigger a product alert',()=>{
 const data={...wb,report:{...wb.report,items:[],totals:{sales:0,payable:-27}},rows:{},unassigned:{storage:2700}};
 const result=accountFinance(data,'wb',new Map(),[]);
 assert.equal(result.profit,-2700);
 assert.equal(result.losses.length,0);
});
test('item and daily loss use identical allocated fees, taxes and FIFO',()=>{
 const data={...ozon,report:{...ozon.report,metrics:{...ozon.report.metrics,storage:170}},
  rows:{77:{...ozon.rows[77],storage:17000,shared:{storage:17000}}}};
 const rules=[{code:'77',start:day,end:day,cents:3000}];
 const single=itemFinance(data,catalog.cards[1],new Map(),rules,6);
 const all=accountFinance(data,'ozon',new Map(),rules,6);
 assert.equal(all.profit,single.profit);
 assert.equal(all.losses[0].profit,single.profit);
 assert.ok(all.losses[0].shared);
 assert.match(accountFinance(data,'ozon',new Map(),[],6).reason,/партии/);
});

test('one unpriced item prevents a full total but keeps verified losses',()=>{
 const data={...wb,report:{...wb.report,items:[...wb.report.items,{nmId:'12',quantity:1}]}};
 const result=accountFinance(data,'wb',new Map(),[{code:'11',start:day,end:day,cents:3000}]);
 assert.equal(result.profit,null);
 assert.equal(result.incomplete,true);
 assert.equal(result.losses[0].profit,-1800);
});
