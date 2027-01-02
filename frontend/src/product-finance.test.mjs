import test from 'node:test';
import assert from 'node:assert/strict';
import {combinedFinance,itemFinance} from './product-finance.mjs';

const day='2026-12-29';
const wb={market:'wb',id:'1'};
const oz={market:'ozon',sku:'1'};
const index=new Map([['1',{lots:[{receivedOn:day}],daily:[
 {day,sales:{WB:2,Ozon:1},channels:{WB:3500,Ozon:2400}}]}]]);
const data={report:{start:day,end:day,items:[{nmId:'1',quantity:2}],totals:{sales:100,payable:83}},
 rate:6,rows:{1:{gross:10000,commission:1500,delivery:200}},unassigned:{}};
test('FIFO and separate overrides use digitization rules, weighted margin and ROI',()=>{
 const a=itemFinance(data,wb,index,[]);
 assert.equal(a.profit,4200);
 const b=itemFinance({report:{since:day,to:day,products:[{sku:1,sales_quantity:1}],
   metrics:{realization:200,sales_amount:175,discount_points:25}},
  rows:{1:{gross:20000,discount:2500,commission:4000,ads:500}},unassigned:{},costs:{1:{fulfillment:2}}},
  oz,index,[{code:'1',start:day,end:day,cents:2500}],6);
 assert.equal(b.adjusted,true);
 assert.equal(b.tax,1050);
 assert.equal(b.cogs,2700);
 assert.equal(b.profit,11750);
 const total=combinedFinance([a,b]);
 assert.equal(total.margin,15950*100/30000);
 assert.equal(total.roi,15950*100/6200);
});
test('missing FIFO, no positive denominator and zero sales',()=>{
 const a=itemFinance(data,wb,new Map(),[]);
 assert.equal(a.profit,null);
 assert.equal(combinedFinance([a]),null);
 const b=itemFinance({...data,rows:{...data.rows,2:{delivery:50}}},{...wb,id:2},index,[]);
 assert.equal(b.profit,-50);
 assert.equal(b.margin,null);
 assert.equal(b.roi,null);
 assert.equal(b.perUnit,null);
});
