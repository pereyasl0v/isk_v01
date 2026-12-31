const TYPES=[
 {key:'delivering',label:'Заказано',color:'#268bc1'},
 {key:'delivered',label:'Продано',color:'#26865a'},
 {key:'returned',label:'Возвращено',color:'#d99a31'},
 {key:'cancelled',label:'Отменено',color:'#dc7065'}
];
export const ozonHistoryLabel=key=>TYPES.find(type=>type.key===key)?.label||'Заказано';

export function postingStatusGroup(posting){
 const status=String(posting?.status||posting?.substatus||'').toLowerCase().trim();
 if(status==='returned')return 'returned';
 if(['cancelled','canceled','posting_cancelled','posting_canceled','not_accepted'].includes(status))return 'cancelled';
 if(['delivered','posting_delivered','posting_received'].includes(status))return 'delivered';
 return 'delivering';
}

const count=value=>Number.isSafeInteger(Number(value))&&Number(value)>0?Number(value):0;

// Sales in accruals are gross. A returned unit has already been sold.
function splitProducts(posting){
 const base=postingStatusGroup(posting);
 const groups=new Map();
 for(const product of posting.products||[]){
  const {quantity,returned_quantity,refused_quantity,sold_quantity,...item}=product;
  const qty=count(quantity);
  const returned=Math.min(qty,count(returned_quantity)||(base==='returned'?qty:0));
  const remaining=qty-returned;
  const cancelled=base==='cancelled'?remaining:Math.min(remaining,count(refused_quantity));
  const available=remaining-cancelled;
  const sold=base==='delivered'?available:Math.min(available,Math.max(0,count(sold_quantity)-returned));
  for(const [status,units] of [['delivering',available-sold],['delivered',sold],['returned',returned],['cancelled',cancelled]]){
   if(!units)continue;
   if(!groups.has(status))groups.set(status,[]);
   groups.get(status).push({...item,quantity:units});
  }
 }
 return groups;
}

export function ozonHistoryRows(postings){
 return postings.flatMap(posting=>Array.from(splitProducts(posting),([status,products])=>{
  const scheme=String(posting.scheme||'FBO').toUpperCase();
  const units=products.reduce((sum,p)=>sum+p.quantity,0);
  const items=products.map(p=>(p.offer_id||p.sku)+(products.length>1&&p.quantity>1?' × '+p.quantity:'')).join('; ');
  return {...posting,id:[scheme,posting.number,status].join(':'),status,scheme,products,units,items,
   event_date:posting.created_at||posting.in_process_at};
 }));
}

export function shipmentStatusSummary(postings,{types=TYPES,classify,previewCount=4}={}){
 const totals=Object.fromEntries(types.map(type=>[type.key,0]));
 let cancelledPostings=0;
 for(const posting of Array.isArray(postings)?postings:[]){
  const groups=classify?new Map([[classify(posting),posting.products||[]]]):splitProducts(posting);
  for(const [group,products] of groups){
   const quantity=products.reduce((sum,p)=>sum+count(p.quantity),0);
   if(group in totals)totals[group]+=quantity;
   if(group==='cancelled'&&quantity)cancelledPostings++;
  }
 }
 const total=Object.values(totals).reduce((sum,n)=>sum+n,0);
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
  units:total,
  cancelledUnits:totals.cancelled,
  cancelledPostings,
  items,
  preview:items.slice(0,previewCount),
  gradient:stops.length?'conic-gradient('+stops.join(', ')+')':'#e7ece9'
 };
}
