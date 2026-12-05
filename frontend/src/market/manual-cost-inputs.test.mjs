import assert from 'node:assert/strict';
import test from 'node:test';
import {createDraft, createProduct, calculatePreliminaryCost, batchVolumeM3} from './preliminary-costing.mjs';

function workbookDraft(){
 const draft=createDraft();
 draft.selectedRoute='route1';
 draft.route1.yuanToRubRate=14.5;
 const rows=[
  ['Щипцы СВП',400,2000,.667,3,69414.89076923077],
  ['Шпилькосъёмник',300,960,.018,3,22958.77846153846],
  ['Уменьшители',750,1200,.033,6.5,29861.111907692302],
  ['Хомуты',500,2500,.055,6.5,61730.58484615384],
  ['Заколка',540,1404,.01512,13,35834.03562461538],
 ];
 draft.products=rows.map(([name,quantity,batchPriceYuan,volumeM3,dutyPercent])=>({
  ...createProduct(),name,quantity,batchPriceYuan,volumeM3,dutyPercent,
  priceMode:'batch',unitPriceYuan:99,chinaDeliveryIncluded:true,
  deliveryToGuangzhouEnabled:true,deliveryToGuangzhouYuan:340,
  volumeMode:'manual',lengthCm:10,widthCm:10,heightCm:10,
 }));
 return {draft,expected:rows.map(row=>row[5])};
}

test('five original Excel rows match with manual batch volumes, duties and total purchase prices',()=>{
 const {draft,expected}=workbookDraft();
 const result=calculatePreliminaryCost(draft);
 result.products.forEach((product,i)=>assert.ok(Math.abs(product.route1.totalRub-expected[i])<1e-7));
 assert.ok(Math.abs(result.summary.route1.totalRub-219799.40160923076)<1e-7);
 assert.deepEqual(calculatePreliminaryCost(JSON.parse(JSON.stringify(draft))),result);
});

test('changing one product duty only changes its cost',()=>{
 const {draft}=workbookDraft();
 const before=calculatePreliminaryCost(draft);
 draft.products[0].dutyPercent=13;
 const after=calculatePreliminaryCost(draft);
 assert.notEqual(after.products[0].route1.totalRub,before.products[0].route1.totalRub);
 assert.deepEqual(after.products.slice(1),before.products.slice(1));
});

test('manual volume stays fixed when quantity changes and dimensions are preserved',()=>{
 const {draft}=workbookDraft();
 const p=draft.products[0];
 p.quantity=800;
 assert.equal(batchVolumeM3(p),.667);
 p.volumeMode='dimensions';
 assert.equal(batchVolumeM3(p),.8);
});

test('Chinese delivery is counted once according to the inclusion flag on both routes',()=>{
 const {draft}=workbookDraft();
 draft.products=draft.products.slice(0,1);
 const p=draft.products[0];
 for(const route of ['route1','route2']){
  draft.selectedRoute=route;
  const key=route==='route1'?'supplierTotalYuan':'purchaseTotalYuan';
  assert.equal(calculatePreliminaryCost(draft).products[0][route][key],2000);
  p.chinaDeliveryIncluded=false;
  assert.equal(calculatePreliminaryCost(draft).products[0][route][key],2340);
  p.chinaDeliveryIncluded=true;
 }
});
