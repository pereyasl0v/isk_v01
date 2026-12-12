import test from 'node:test';
import assert from 'node:assert/strict';
import {wbSupplyPlan} from './wb-supply-plan.mjs';

test('plans enough stock after accounting for demand during delivery',()=>{
 const plan=wbSupplyPlan({stock:20,orders:30},30,30,7);
 assert.equal(plan.rate,1);
 assert.equal(plan.required,17);
 assert.equal(plan.daysLeft,20);
});

test('flags shortage before arrival without ordering stock for lost demand',()=>{
 const plan=wbSupplyPlan({stock:3,orders:30},30,30,7);
 assert.equal(plan.required,30);
 assert.equal(plan.runsOutBeforeDelivery,true);
});

test('requires observed orders and known stock for a recommendation',()=>{
 assert.equal(wbSupplyPlan({stock:10,orders:0},30,30,7).required,null);
 assert.equal(wbSupplyPlan({stock:null,orders:10},30,30,7).required,null);
 assert.equal(wbSupplyPlan({stock:200,orders:10},30,30,7).required,0);
});

const now=new Date('2026-12-12T09:00:00Z');
const {wbPlanningCoverage,wbPlanningDefaultPeriod,wbPlanningForecast,wbPlanningSyncPeriod}=await import('./wb-planning-data.mjs');
const activity={start:'2026-11-29',end:'2026-12-12',
 days:Array.from({length:14},(_,i)=>({date:new Date(Date.parse('2026-11-29')+i*86400000).toISOString().slice(0,10)})),
 demand_by_day:[{nmId:'10',model:'FBW',date:'2026-12-10',orders:3},{nmId:'10',model:'FBS',date:'2026-12-11',orders:2},{nmId:'10',model:'FBW',date:'2026-12-12',orders:1}]};
const stocks={at:'2026-12-11T15:00:00Z',rows:[{nmId:'10',model:'FBW',quantity:8},{nmId:'10',model:'FBS',quantity:7}]};
test('planning slices the overview cache locally and uses older stock snapshots',()=>{
 const period={from:'2026-12-10',to:'2026-12-12'};
 assert.equal(wbPlanningCoverage(activity,period,now).complete,true);
 assert.deepEqual(wbPlanningForecast(stocks,activity,period,now),[
  {nmId:'10',model:'FBW',stock:8,orders:4},{nmId:'10',model:'FBS',stock:7,orders:2}]);
 const narrow=wbPlanningForecast(stocks,activity,{from:'2026-12-12',to:'2026-12-12'},now);
 assert.equal(narrow.find(row=>row.model==='FBW').orders,1);
 assert.equal(narrow.find(row=>row.model==='FBS').orders,0);
});
test('zero-order loaded days count as observations but uncovered days never become zero demand',()=>{
 const missing={from:'2026-11-28',to:'2026-12-12'};
 assert.deepEqual(wbPlanningCoverage(activity,missing,now).missing,['2026-11-28']);
 assert.deepEqual(wbPlanningForecast(stocks,activity,missing,now),[]);
 assert.equal(wbPlanningCoverage(activity,{from:'2026-11-29',to:'2026-12-01'},now).complete,true);
 assert.ok(wbPlanningForecast(stocks,activity,{from:'2026-11-29',to:'2026-12-01'},now).every(row=>row.orders===0));
});
test('planning defaults to dates actually stored in the shared history',()=>{
 assert.deepEqual(wbPlanningDefaultPeriod({...activity,end:'2026-12-11'},now),{from:'2026-11-29',to:'2026-12-11'});
 assert.deepEqual(wbPlanningDefaultPeriod(activity,now),{from:'2026-11-29',to:'2026-12-12'});
 assert.deepEqual(wbPlanningSyncPeriod(activity,{from:'2026-12-10',to:'2026-12-11'},now),{from:'2026-11-29',to:'2026-12-12'});
 assert.equal(wbPlanningCoverage(activity,{from:'2026-12-12',to:'2026-12-13'},now).valid,false);
});
test('legacy history fallback deduplicates SRIDs and excludes cancelled and unknown-model demand',()=>{
 const base={...activity};delete base.demand_by_day;
 const row={id:'a',sku:'10',date:'2026-12-12T12:00:00',model:'FBW',cancelled:false};
 base.history_orders=[row,row,{...row,id:'b',cancelled:true},{...row,id:'c',model:'unknown'}];
 const forecast=wbPlanningForecast(stocks,base,{from:'2026-12-12',to:'2026-12-12'},now);
 assert.equal(forecast.find(row=>row.model==='FBW').orders,1);
});

test('planning refresh includes the common overview window even for a one-day selection',()=>{
 assert.deepEqual(wbPlanningSyncPeriod(null,{from:'2026-12-12',to:'2026-12-12'},now),{from:'2026-11-29',to:'2026-12-12'});
});
