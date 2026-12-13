// nmID stays a string and is scoped to the connected WB account. It is never
// matched to an Ozon product ID or seller article automatically.
export function wbCatalogProducts(data){
 const products=new Map();
 const add=(id,fields={})=>{
  id=String(id??'');if(!/^\d{1,30}$/.test(id))return;
  const previous=products.get(id)||{id,name:'',offer_id:'',barcodes:[]};
  products.set(id,{...previous,...Object.fromEntries(Object.entries(fields).filter(([,value])=>value!=null&&value!=='')),id});
 };
 for(const row of data?.stocks?.rows||[])add(row.nmId);
 for(const [id,article] of Object.entries(data?.activity?.articles||{}))add(id,{name:article,offer_id:article});
 for(const row of data?.activity?.history_orders||[])add(row.sku,{offer_id:row.article});
 for(const [id,name] of Object.entries(data?.stocks?.products||{}))add(id,{name});
 for(const row of data?.stocks?.catalog||[])add(row.id,row);
 return [...products.values()].map(row=>({...row,name:row.name||row.offer_id||'Товар '+row.id}))
  .sort((a,b)=>a.name.localeCompare(b.name,'ru')||a.id.localeCompare(b.id));
}
