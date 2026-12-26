import test from 'node:test';
import assert from 'node:assert/strict';
import {statePollDelay,keepUnchangedState} from './state-polling.mjs';

test('active jobs are polled promptly, idle and background tabs conservatively',()=>{
 assert.equal(statePollDelay(true,true),2_000);
 assert.equal(statePollDelay(false,true),30_000);
 assert.equal(statePollDelay(true,false),60_000);
 assert.equal(statePollDelay(false,false),60_000);
});

test('identical polling responses preserve React state identity',()=>{
 const previous={account_id:'a',job:{running:false,message:'Готово'},digitization_days:{updated_at:'2026-11-24'}};
 const equal=JSON.parse(JSON.stringify(previous));
 assert.equal(keepUnchangedState(previous,equal),previous);
 const changed={...equal,job:{...equal.job,running:true}};
 assert.equal(keepUnchangedState(previous,changed),changed);
 assert.deepEqual(keepUnchangedState(null,changed),changed);
});

test('WB overview includes Moscow today and keeps its range within the API limit', async()=>{
 const {wbOverviewPeriod}=await import('./wb-overview-period.mjs');
 assert.deepEqual(wbOverviewPeriod(14,new Date('2026-12-05T18:00:00Z')),
  {from:'2026-11-22',to:'2026-12-05'});
 assert.deepEqual(wbOverviewPeriod(7,new Date('2026-12-05T21:05:00Z')),
  {from:'2026-11-30',to:'2026-12-06'});
 const range=wbOverviewPeriod(90,new Date('2026-12-05T18:00:00Z'));
 assert.equal((Date.parse(range.to)-Date.parse(range.from))/86400000+1,90);
});

test('WB requests stale current-day data after ten minutes and when a date is missing',async()=>{
 const {wbOverviewPeriod,wbActivityFresh}=await import('./wb-overview-period.mjs');
 const now=new Date('2026-12-05T18:00:00Z');
 const period=wbOverviewPeriod(14,now);
 const snapshot={order_feed_version:1,start:period.from,end:period.to,at:'2026-12-05T17:50:01Z'};
 assert.equal(wbActivityFresh(snapshot,period,now),true);
 assert.equal(wbActivityFresh({...snapshot,at:'2026-12-05T17:50:00Z'},period,now),false);
 assert.equal(wbActivityFresh({...snapshot,end:'2026-12-04'},period,now),false);
 assert.equal(wbActivityFresh(null,period,now),false);
});

import {readWbLegacyInputs} from './wb-finance-inputs.js';

test('WB browser input migration preserves zero costs and USN without importing or clearing expenses',()=>{
 const previous=globalThis.localStorage;
 const values=new Map([
  ['isk:wb:costs:shop',JSON.stringify({'12|0|123':'0','13|0|456':'35.75','bad':'9','14|0|789':'-1'})],
  ['isk:wb:daily-expenses:shop',JSON.stringify({'2026-12-05':'10.5','2026-12-04':'-2','wrong':'3'})],
  ['isk:wb:usn-rate:shop','0'],
 ]);
 globalThis.localStorage={getItem:key=>values.get(key)??null};
 try{
  const legacy=readWbLegacyInputs('shop');
  assert.equal(legacy.exists,true);
  assert.deepEqual(legacy.body,{costs:{'12|0|123':0,'13|0|456':35.75},tax_rate:0});
  assert.deepEqual(legacy.keys,['isk:wb:costs:shop','isk:wb:usn-rate:shop']);
  assert.equal(values.size,3); // Never remove browser data before successful server import.
  assert.equal(readWbLegacyInputs('another-account').exists,false);
  for(const key of legacy.keys)values.delete(key);
  assert.equal(readWbLegacyInputs('shop').exists,false);
  assert.ok(values.has('isk:wb:daily-expenses:shop'));
 }finally{globalThis.localStorage=previous}
});

test('WB browser input migration handles disabled storage without inventing costs',()=>{
 const previous=globalThis.localStorage;
 globalThis.localStorage={getItem:()=>{throw new Error('disabled')}};
 try{assert.deepEqual(readWbLegacyInputs('shop').body,{costs:{}})}
 finally{globalThis.localStorage=previous}
});


test('WB account refresh retains cached history and respects the ninety-day API boundary',async()=>{
 const {wbAccountPeriod,wbAccountUpdatedAt}=await import('./wb-overview-period.mjs');
 const now=new Date('2026-12-08T12:00:00Z');
 assert.deepEqual(wbAccountPeriod(null,now),{from:'2026-11-25',to:'2026-12-08'});
 assert.equal(wbAccountPeriod({start:'2026-10-01'},now).from,'2026-10-01');
 assert.equal(wbAccountPeriod(null,now,'2026-10-15').from,'2026-10-15');
 assert.equal(wbAccountPeriod({start:'2020-01-01'},now).from,'2026-09-10');
 assert.equal(wbAccountUpdatedAt({stocks:{at:'2026-12-08T10:00:00Z'}}),undefined);
 assert.equal(wbAccountUpdatedAt({stocks:{at:'2026-12-08T10:00:00Z'},activity:{at:'2026-12-08T09:00:00Z'}}),'2026-12-08T09:00:00Z');
});

test('WB backfills the official order feed even when the legacy snapshot is fresh',async()=>{
 const {wbOverviewPeriod,wbActivityFresh}=await import('./wb-overview-period.mjs');
 const now=new Date('2026-12-09T15:00:00Z'),period=wbOverviewPeriod(14,now);
 assert.equal(wbActivityFresh({start:period.from,end:period.to,at:now.toISOString(),history_orders:[]},period,now),false);
});

test('WB official feed status takes precedence over stale legacy sales status',async()=>{
 const {wbOrderHistory}=await import('./wb-order-history.mjs');
 const row={id:'one',sku:'10',date:'2026-12-08T12:00:00',quantity:1,source:'order_feed',status:'sold',cancelled:false};
 const result=wbOrderHistory({history_orders:[row],history_sales:[{order_id:'one',status:'returned'}]},
  {from:'2026-12-08',to:'2026-12-08'});
 assert.equal(result[0].status,'sold');
});
