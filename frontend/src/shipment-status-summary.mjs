const TYPES=[
 {key:'delivering',label:'Заказано',color:'#268bc1'},
 {key:'delivered',label:'Продано',color:'#26865a'},
 {key:'returned',label:'Возвращено',color:'#d99a31'},
 {key:'cancelled',label:'Отменено',color:'#dc7065'}
];
export const ozonHistoryLabel=key=>TYPES.find(type=>type.key===key)?.label||'Заказано';

export function postingStatusGroup(posting){
 const status=String(posting?.status||posting?.substatus||'').toLowerCase().trim();
 const products=posting?.products||[];
 if(status==='returned'||products.some(p=>p.returned_quantity>0))return 'returned';
 if(['cancelled','canceled','posting_cancelled','posting_canceled','not_accepted'].includes(status))return 'cancelled';
 if(products.length&&products.every(p=>p.refused_quantity>=p.quantity&&p.quantity>0))return 'cancelled';
 if(['delivered','posting_delivered','posting_received'].includes(status)||products.some(p=>p.sold_quantity>0))return 'delivered';
 return 'delivering';
}

export function historyContents(products=[]){
 return products.map(p=>{
  const count=p.quantity>1?' × '+p.quantity:'';
  const affected=p.returned_quantity||p.refused_quantity;
  if(products.length===1&&affected===p.quantity)return (p.offer_id||p.sku)+count;
  const detail=p.returned_quantity?'возвращено':p.refused_quantity?'отменено':'';
  return (p.offer_id||p.sku)+count+(detail?' ('+detail+' '+(p.returned_quantity||p.refused_quantity)+' из '+p.quantity+')':'');
 }).join('; ');
}

export function shipmentStatusSummary(postings,{types=TYPES,classify=postingStatusGroup,previewCount=4}={}){
 const rows=Array.isArray(postings)?postings:[];
 const totals=Object.fromEntries(types.map(type=>[type.key,0]));
 let units=0,cancelledUnits=0;
 for(const posting of rows){
  const group=classify(posting);
  if(group in totals)totals[group]++;
  const quantity=(Array.isArray(posting?.products)?posting.products:[])
   .reduce((sum,item)=>{
    const n=Number(item?.quantity);
    return sum+(Number.isFinite(n)&&n>0?n:0);
   },0);
  units+=quantity;
  if(group==='cancelled')cancelledUnits+=quantity;
 }
 const total=rows.length;
 const items=types.map(type=>({
  ...type,count:totals[type.key],percentage:total?totals[type.key]/total*100:0
 }));
 let offset=0;
 const stops=items.filter(item=>item.count>0).map(item=>{
  const start=offset;
  offset+=item.percentage;
  return item.color+' '+start.toFixed(4)+'% '+offset.toFixed(4)+'%';
 });
 return {
  total,
  units,
  cancelledUnits,
  cancelledPostings:totals.cancelled,
  items,
  preview:items.slice(0,previewCount),
  gradient:stops.length?'conic-gradient('+stops.join(', ')+')':'#e7ece9'
 };
}
