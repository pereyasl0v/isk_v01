import test from 'node:test';
import assert from 'node:assert/strict';
import {wbCatalogProducts} from '../wb-product-catalog.mjs';

test('WB catalogue deduplicates stock variants, retains zero-stock and historical cards, and prefers Content names',()=>{
 const rows=wbCatalogProducts({stocks:{rows:[{nmId:'10',chrtId:'a'},{nmId:'10',chrtId:'b'}],products:{'10':'Название из остатков'},catalog:[{id:'10',name:'Полное название',offer_id:'SKU'},{id:'9007199254740993',name:'Без остатков',offer_id:'ZERO',barcodes:['0001']}]},activity:{articles:{'11':'Исторический артикул'},history_orders:[{sku:'12',article:'OLD'}]}});
 assert.equal(rows.length,4);
 assert.equal(rows.find(r=>r.id==='10').name,'Полное название');
 assert.equal(rows.find(r=>r.id==='10').offer_id,'SKU');
 assert.deepEqual(rows.find(r=>r.id==='9007199254740993').barcodes,['0001']);
 assert.equal(rows.find(r=>r.id==='12').name,'OLD');
 assert.equal(wbCatalogProducts({stocks:{rows:[{nmId:'10'}]}})[0].name,'Товар 10');
 assert.deepEqual(wbCatalogProducts(null),[]);
});
