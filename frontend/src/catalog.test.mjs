import test from 'node:test';
import assert from 'node:assert/strict';
import {accountNames,linkChoices,groups,metrics,match,found,closedRange,productLink} from './catalog.mjs';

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
test('sales include days with one report, including actual zero, independently of orders',()=>{
 const v=metrics([oz,wb],'sales');
 assert.deepEqual(v.sales,[0,0,6]);
 assert.deepEqual(v.sold,{rate:2,count:3,total:6});
 assert.equal(v.ozon,4/3);assert.equal(v.wb,1);
 assert.equal(v.ordered.rate,4.5);
 assert.equal(v.stock,18);assert.equal(v.cover,9);
 assert.equal(metrics([oz]).sold.count,3);
 assert.equal(metrics([oz,{...oz,sales:[0,1,1]}],'sales').rate,2);
});
test('159 days of Ozon and 115 days of WB retain all earlier sales in both modes',()=>{
 const pair=[
  {...oz,sales:[189,...Array(157).fill(0),414],orders:Array(159).fill(1)},
  {...wb,sales:[...Array(44).fill(null),...Array(114).fill(0),59],orders:Array(159).fill(null)}
 ];
 const v=metrics(pair,'sales');
 assert.deepEqual(v.sold,{total:662,count:159,rate:662/159});
 assert.equal(v.ozon,603/159);
 assert.equal(v.wb,59/115);
 assert.equal(v.channels.wb.count,115);
 assert.equal(v.channels.wb.points[0],null);
 assert.equal(v.points[0],189);
 assert.equal(v.points.at(-1),473);
 assert.equal(v.cover,Math.floor(18*159/662));
 assert.deepEqual(metrics(pair).sold,v.sold);
 assert.equal(metrics(pair).ordered.total,null);
});
test('disjoint histories, returns and fully unknown days remain distinct',()=>{
 const a={...oz,sales:[null,-2,null]},b={...wb,sales:[4,null,null]};
 const v=metrics([a,b],'sales');
 assert.deepEqual(v.points,[4,-2,null]);
 assert.deepEqual(v.active,{total:2,count:2,rate:1});
 assert.equal(v.ozon,-2);
 assert.equal(v.wb,4);
 assert.deepEqual(metrics([b,a],'sales').sales,v.sales);
 const none={...wb,sales:[null,null,null]};
 assert.equal(metrics([a,none],'sales').wb,null);
 assert.equal(metrics([none,none],'sales').sold.total,null);
});
test('absent stock or no positive sales never produces a misleading forecast',()=>{
 assert.equal(metrics([{...oz,stock:null},wb]).stock,null);
 assert.equal(metrics([{...oz,sales:[null,null,null]}],'sales').rate,null);
 assert.equal(metrics([{...wb,sales:[-1,0,0]}],'sales').cover,null);
 assert.equal(metrics([wb]).ozon,null);
});
test('Moscow presets end yesterday across year boundaries',()=>{
 assert.deepEqual(closedRange(7,new Date('2026-01-01T21:30:00Z')),{from:'2025-12-26',to:'2026-01-01'});
});

test('only two free cards can form a pair, even when a linked source is offline',()=>{
 const list=groups([oz,{...wb,group:oz.group},
  {...oz,key:'free1',group:'free1'},{...wb,key:'free2',group:'free2',title:'Отдельный товар'},
  {...wb,key:'hidden',group:'hidden',linked:true}]);
 assert.deepEqual(linkChoices(list[0],list),[]);
 assert.deepEqual(linkChoices(list[1],list).map(g=>g.id),['free2']);
 assert.deepEqual(linkChoices(list[3],list),[]);
});

test('orders drive coverage by default, with separate totals for the two marketplaces',()=>{
 const combined=metrics([oz,wb]);
 assert.equal(combined.mode,'orders');
 assert.deepEqual(combined.points,[4,null,5]);
 assert.equal(combined.rate,4.5);
 assert.equal(combined.ozon,2);
 assert.equal(combined.wb,2.5);
 assert.equal(combined.cover,4);
 assert.equal(metrics([oz]).cover,5);
 assert.equal(metrics([wb]).cover,3);
 assert.equal(metrics([oz],'sales').cover,7);
 assert.equal(metrics([wb],'sales').cover,8);
 assert.deepEqual(combined.channels.wb.points,[2,null,3]);
});
test('unknown and zero orders do not fall back to sales, no rounding before division',()=>{
 assert.equal(metrics([{...oz,orders:[null,null,null]}]).cover,null);
 assert.equal(metrics([{...oz,orders:[0,0,0]}]).cover,null);
 assert.equal(metrics([{...oz,orders:[1,1,0]}]).cover,15);
 assert.equal(metrics([{...oz,stock:0}]).cover,0);
});
test('account display labels avoid raw IDs and keep stable numbering across refreshes',()=>{
 const list=[{market:'wb',id:'z',label:'secret'},{market:'ozon',id:'u',label:'123456789'}];
 assert.equal(accountNames(list).get('z').display,'Wildberries');
 list.push({market:'wb',id:'b'});
 const labels=accountNames(list);
 assert.equal(labels.get('u').display,'Ozon');
 assert.equal(labels.get('z').display,'Wildberries · Кабинет 2');
 assert.equal(accountNames(list.reverse()).get('z').display,labels.get('z').display);
});
