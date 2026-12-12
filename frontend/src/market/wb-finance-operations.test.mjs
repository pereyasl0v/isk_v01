import test from 'node:test';
import assert from 'node:assert/strict';
import {wbFinanceOperations} from '../wb-finance-operations.mjs';
const first={id:'9007199254740992',sales:1000,for_pay:850,delivery:100,storage:20,processing:10,payable:650};
const second={id:'9007199254740993',sales:500,for_pay:400,delivery:50,storage:5,processing:0,payable:355};
test('WB report components aggregate across a period and reconcile to marketplace deductions',()=>{
 const rows=wbFinanceOperations([first,second,first]);
 assert.equal(rows.find(r=>r.key==='realization').amount,-250);
 assert.equal(rows.find(r=>r.key==='delivery').amount,-150);
 assert.equal(rows.find(r=>r.key==='delivery').count,2);
 assert.equal(rows.find(r=>r.key==='processing').count,1);
 assert.equal(rows.find(r=>r.key==='other').amount,-60);
 assert.equal(rows.reduce((sum,r)=>sum+r.amount,0),650+355-1000-500);
 assert.ok(rows.every((r,i)=>i===0||Math.abs(rows[i-1].amount)>=Math.abs(r.amount)));
});
test('selected day is calculated only from its reports; corrections keep their sign',()=>{
 const rows=wbFinanceOperations([second]);
 assert.equal(rows.find(r=>r.key==='other').amount,10);
 assert.equal(rows.find(r=>r.key==='delivery').amount,-50);
 assert.equal(rows.find(r=>r.key==='storage').count,1);
});
test('zero-net reversals retain report counts and missing fields do not fabricate charges',()=>{
 const refund={...first,id:'refund',sales:-1000,for_pay:-850,delivery:-100,storage:-20,processing:-10,payable:-650};
 const rows=wbFinanceOperations([first,refund]);
 assert.ok(rows.every(r=>r.amount===0&&r.count===2));
 assert.deepEqual(wbFinanceOperations([]),[]);
 assert.deepEqual(wbFinanceOperations([{id:'missing'}]),[]);
 assert.equal(wbFinanceOperations([{id:'x',storage:'0.29'},{id:'y',storage:'0.01'}])[0].amount,-0.3);
});
