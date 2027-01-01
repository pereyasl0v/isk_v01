import test from 'node:test';
import assert from 'node:assert/strict';
import {nameOptions,suggestions,applyChoices,currentDraft} from './product-names.mjs';
import {groups,metrics,linkChoices,found} from '../catalog.mjs';

const local = {id:'isk',name:'Щипцы для плитки',article:'SVP',aliases:['Щипцы СВП'],markets:[]};
const wb = {market:'wb',id:'1',key:'wb:a:1',group:'wb:a:1',name:'Щипцы СВП'};
const oz = {market:'ozon',id:'2',key:'account:b:2',group:'account:b:2',name:'Щипцы'};
test('history and catalog matches are distinguished, ranked and deduplicated',()=>{
 const options=nameOptions({names:['Щипцы  для плитки','Щипцы СВП','Шпилькосъёмник'],catalog:[local]});
 assert.equal(options.length,2);
 assert.equal(suggestions(options,"щипцы свп").matches[0].id,local.id);
 assert.equal(suggestions(options,'щипцы свп').exact.id,local.id);
 assert.equal(suggestions(options,'SVP').matches[0].id,local.id);
 assert.equal(suggestions(options,'шпилькосъемник').exact.name,'Шпилькосъёмник');
 assert.equal(suggestions(options,'плитки').matches[0].id,local.id);
 assert.equal(suggestions(options,'Другое',local.id).selected.name,local.name);
});
test('confirmation keeps calculation intact and matches by line ID',()=>{
 const draft={products:[{id:'one'},{id:'two'}]};
 const next=applyChoices(draft,new Map([['two',local.id]]));
 assert.equal(next.products[1].catalogId,local.id);
 assert.deepEqual(next.products[0],draft.products[0]);
 assert.equal(draft.products[1].catalogId,undefined);
});
test('unlisted product is searchable and has no invented sales or stock',()=>{
 const list=groups([wb,oz],[local,{...local,id:'second'}]);
 assert.equal(list.length,4);
 assert.ok(found(list[0],'свп'));
 assert.equal(metrics([]).stock,null);
 assert.equal(metrics([]).rate,null);
 assert.equal(metrics([]).cover,null);
 assert.equal(linkChoices(list[0],list).length,2);
});
test('only the remaining free marketplace can be attached, including when a source is offline',()=>{
 const list=groups([{...wb,group:local.id},oz,{...wb,key:'other',group:'other'}],[{...local,markets:['wb']}]);
 assert.equal(list.length,3);
 assert.equal(list[0].name,local.name);
 assert.deepEqual(linkChoices(list[0],list).map(g=>g.id),[oz.group]);
 const complete={...list[0],markets:['wb','ozon']};
 assert.deepEqual(linkChoices(complete,list),[]);
});

test('rename follows only the selected ID, even when labels coincide',()=>{
 const rows=[{name:"Щипцы СВП",catalogId:local.id,quantity:55},{name:"Щипцы СВП"}];
 const draft={products:rows};
 const options=nameOptions({catalog:[local]});
 const next=currentDraft(draft,options);
 assert.deepEqual(next.products[0],{...rows[0],name:local.name});
 assert.equal(next.products[1],rows[1]);
 assert.equal(currentDraft(next,options),next);
 assert.equal(currentDraft(draft,[]),draft);
});
