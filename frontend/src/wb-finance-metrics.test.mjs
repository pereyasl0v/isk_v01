import test from 'node:test';
import assert from 'node:assert/strict';
import {wbPeriodMetrics} from './wb-finance-metrics.mjs';
import {previousPeriodRange,compareMetric,comparisonTone} from './digitization-comparison.mjs';

const inputs={loaded:true,values:{tax_rate:6,costs:{'12|M|345':80}}};
const day={start:'2026-12-01',end:'2026-12-01',reports:[{start:'2026-12-01',detail:true}],
 items:[{nmId:12,size:'M',barcode:'345',quantity:2}],totals:{sales:1000,payable:650,storage:50}};

test('WB compares equal closed windows including the month boundary',()=>{
 assert.deepEqual(previousPeriodRange('2026-12-01','2026-12-30'),{from:'2026-11-01',to:'2026-11-30',days:30});
 assert.equal(previousPeriodRange('2026-11-30','2026-12-31'),null);
});
test('WB applies the same input costs and tax to both periods',()=>{
 const current=wbPeriodMetrics(day,inputs);
 const previous=wbPeriodMetrics({...day,totals:{sales:500,payable:150,storage:75}},inputs);
 assert.equal(current.periodComplete,true);
 assert.equal(current.values.tax,60);
 assert.equal(current.values.profit,430);
 assert.equal(previous.values.profit,-40);
 assert.equal(compareMetric(current.values.profit,previous.values.profit).delta,470);
 assert.equal(comparisonTone(compareMetric(current.values.storage,previous.values.storage),'lower'),'positive');
});
test('Incomplete days and unknown costs are not zeroes',()=>{
 const partial=wbPeriodMetrics({...day,end:'2026-12-02'},inputs);
 assert.equal(partial.periodComplete,false);
 const unknown=wbPeriodMetrics(day,{loaded:true,values:{tax_rate:6,costs:{}}});
 assert.equal(compareMetric(430,unknown.values.profit),null);
 assert.equal(unknown.values.cogs,null);
 assert.equal(unknown.values.tax,60);
});
