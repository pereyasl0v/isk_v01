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
