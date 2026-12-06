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
 const snapshot={start:period.from,end:period.to,at:'2026-12-05T17:50:01Z'};
 assert.equal(wbActivityFresh(snapshot,period,now),true);
 assert.equal(wbActivityFresh({...snapshot,at:'2026-12-05T17:50:00Z'},period,now),false);
 assert.equal(wbActivityFresh({...snapshot,end:'2026-12-04'},period,now),false);
 assert.equal(wbActivityFresh(null,period,now),false);
});

import {readWbLegacyInputs} from './wb-finance-inputs.js';

test('WB browser input migration preserves valid zero values and ignores invalid entries',()=>{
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
  assert.deepEqual(legacy.body,{costs:{'12|0|123':0,'13|0|456':35.75},expenses:{'2026-12-05':10.5,'2026-12-04':-2},tax_rate:0});
  assert.equal(values.size,3); // Never remove browser data before successful server import.
  assert.equal(readWbLegacyInputs('another-account').exists,false);
 }finally{globalThis.localStorage=previous}
});

test('WB browser input migration handles disabled storage without inventing costs',()=>{
 const previous=globalThis.localStorage;
 globalThis.localStorage={getItem:()=>{throw new Error('disabled')}};
 try{assert.deepEqual(readWbLegacyInputs('shop').body,{costs:{},expenses:{}})}
 finally{globalThis.localStorage=previous}
});
