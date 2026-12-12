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

for (const route of ['route1','route2']) {
 test(route+': fixed delivery and onward delivery conserve the quoted amounts by quantity',()=>{
  const draft=createDraft();draft.selectedRoute=route;
  draft.products=[{...createProduct(),name:'Лёгкий',quantity:10,unitNetWeightG:100},
   {...createProduct(),name:'Тяжёлый',quantity:20,unitNetWeightG:200}];
  Object.assign(draft[route],{transportMode:'fixed',fixedTransportRub:5000,spbDeliveryRub:1500,
   containerVolumeM3:0,dutyableFreightPercent:0,vatPercent:0,ownTaxPercent:0});
  const result=calculatePreliminaryCost(draft);
  const costs=result.products.map(p=>p[route]);
  assert.equal(result.summary[route].transportRub,5000);
  assert.equal(result.summary[route].spbDeliveryRub,1500);
  assert.equal(result.summary[route].totalRub,6500);
  assert.deepEqual(costs.map(p=>p.spbDeliveryRub),[500,1000]);
  costs.forEach((p,i)=>assert.ok(Math.abs((route==='route1'?p.freightToRostovRub:p.transportRub)-5000*(i+1)/3)<1e-8));
  costs.forEach(p=>assert.ok(Math.abs(p.costPerUnit-6500/30)<1e-8));
  // Inactive rates and packaging charges cannot change a fixed quote.
  Object.assign(draft[route],{usdToRubRate:999,containerCostUsd:999999,autoFreightUsdPerKg:999,boxCount:99,packagingPerBoxUsd:999,usdToYuanRate:999,freightYuanToRubRate:999});
  assert.equal(calculatePreliminaryCost(draft).summary[route].totalRub,6500);
  draft.products.forEach(p=>p.unitNetWeightG=0);
  const noWeight=calculatePreliminaryCost(draft);
  assert.ok(Math.abs(noWeight.summary[route].totalRub-6500)<1e-8);
  assert.ok(noWeight.warnings.every(w=>!w.includes('вес нетто')));
  noWeight.products.forEach(p=>assert.ok(Math.abs(p[route].costPerUnit-6500/30)<1e-8));
 });
 test(route+': onward rouble delivery is added once after taxes in both transport modes',()=>{
  const {draft}=workbookDraft();draft.selectedRoute=route;
  draft.products.forEach(p=>p.unitNetWeightG=100);
  for(const mode of ['rates','fixed']) {
   Object.assign(draft[route],{transportMode:mode,fixedTransportRub:5000,spbDeliveryRub:0});
   const before=calculatePreliminaryCost(draft);
   draft[route].spbDeliveryRub=1733.75;
   const after=calculatePreliminaryCost(draft);
   assert.ok(Math.abs(after.summary[route].totalRub-before.summary[route].totalRub-1733.75)<1e-7);
   assert.ok(Math.abs(after.products.reduce((sum,p)=>sum+p[route].spbDeliveryRub,0)-1733.75)<1e-7);
  }
 });
}
