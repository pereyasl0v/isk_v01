import test from 'node:test';
import assert from 'node:assert/strict';
import {groups,metrics,match,found,closedRange,productLink} from './catalog.mjs';

const oz={id:'1',market:'ozon',key:'account:a:1',sku:'77',name:'Щипцы СВП',group:'a',stock:10,orders:[2,2,2],sales:[1,0,3]};
const wb={id:'1',market:'wb',key:'wb:b:1',name:'Щипцы СВП усиленные',group:'b',stock:8,orders:[2,null,3],sales:[-1,null,3]};

test('titles, codes and suggestions never link listings without explicit grouping',()=>{
 const list=groups([oz,wb]);
 assert.equal(list.length,2);
 assert.equal(match(...list),1);
 assert.equal(match(...groups([oz,wb].map(v=>({...v,offer_id:'tool'})))),2);
 assert.equal(match(...groups([oz,wb].map(v=>({...v,barcodes:['789']})))),3);
 const [one]=groups([oz,{...wb,group:'a',barcodes:['5678']}]);
 assert.equal(one.cards.length,2);
 assert.ok(found(one,'УСИЛЕННЫЕ 5678'));
 assert.ok(found(one,'77'));
 assert.equal(productLink(oz),'https://www.ozon.ru/product/77/');
 assert.ok(productLink(wb).endsWith('/1/detail.aspx'));
});
test('combine only common days, keep real zeros, count returns and orders independently',()=>{
 const v=metrics([oz,wb]);
 assert.deepEqual(v.sales,[0,null,6]);
 assert.deepEqual(v.sold,{rate:3,count:2,total:6});
 assert.equal(v.ozon,2);assert.equal(v.wb,1);
 assert.equal(v.ordered.rate,4.5);
 assert.equal(v.stock,18);assert.equal(v.cover,6);
 assert.equal(metrics([oz]).sold.count,3);
 assert.equal(metrics([oz,{...oz,sales:[0,1,1]}]).rate,2);
});
test('absent stock or no positive sales never produces a misleading forecast',()=>{
 assert.equal(metrics([{...oz,stock:null},wb]).stock,null);
 assert.equal(metrics([{...oz,sales:[null,null,null]}]).rate,null);
 assert.equal(metrics([{...wb,sales:[-1,0,0]}]).cover,null);
 assert.equal(metrics([wb]).ozon,null);
});
test('Moscow presets end yesterday across year boundaries',()=>{
 assert.deepEqual(closedRange(7,new Date('2026-01-01T21:30:00Z')),{from:'2025-12-26',to:'2026-01-01'});
});
