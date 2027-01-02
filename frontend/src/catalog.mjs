export const marketNames={ozon:'Ozon',wb:'WB'};
const fmt=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
export const num=n=>n==null?'—':fmt.format(n);
export const shortDate=iso=>iso.slice(5).split('-').reverse().join('.');
export function closedRange(days,now=new Date()){
 const moscow=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(now);
 const shift=n=>new Date(Date.parse(moscow)-n*86400000).toISOString().slice(0,10);
 return {from:shift(days),to:shift(1)};
}
const normalize=value=>String(value??'').toLowerCase().replaceAll('ё','е').replace(/[^a-zа-я0-9]+/g,' ').trim();
const terms=value=>new Set(normalize(value).split(' ').filter(x=>x.length>1));
export function match(a,b){
 let score=0;
 const candidates=g=>g.local?[...g.cards,{name:g.name,offer_id:g.article}]:g.cards;
 for(const x of candidates(a))for(const y of candidates(b)){
  if(x.barcodes?.some(code=>code&&y.barcodes?.some(v=>String(v)===String(code))))return 3;
  if(normalize(x.offer_id)&&normalize(x.offer_id)===normalize(y.offer_id))score=2;
  const left=terms(x.name),right=terms(y.name);
  const overlap=[...left].filter(word=>right.has(word)).length;
  if(normalize(x.name)===normalize(y.name)||(overlap>=2&&overlap/Math.min(left.size,right.size)>=0.75))score=Math.max(score,1);
 }
 return score;
}
export function groups(cards,products=[]){
 const map=new Map(products.map(product=>[product.id,{...product,cards:[],local:true}]));
 for(const card of cards){
  if(!map.has(card.group))map.set(card.group,{id:card.group,name:card.title||card.name,cards:[]});
  map.get(card.group).cards.push(card);
 }
 return [...map.values()].map(item=>({...item,search:normalize([item.name,item.article,...(item.aliases||[]),...item.cards.flatMap(c=>
  [c.name,c.sku,c.offer_id,c.id,...(c.barcodes||[])])].join(' '))}));
}
export const linked=item=>item.markets?.length>1||item.cards.length>1||item.cards.some(c=>c.linked);
export function linkChoices(item,all){
 if(linked(item))return [];
 const occupied=item.markets||item.cards.map(card=>card.market);
 return all.filter(g=>{
  if(g.id===item.id||linked(g)||(item.local&&g.local))return false;
  if(!item.local&&!g.local)return true;
  const markets=g.markets||g.cards.map(card=>card.market);
  return !markets.some(m=>occupied.includes(m));
 }).map(g=>({...g,score:match(item,g)}))
  .sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name,'ru'));
}
export const found=(item,query)=>normalize(query).split(' ').every(word=>item.search.includes(word));
const sum=items=>items.length&&items.every(n=>n!=null)?items.reduce((a,b)=>a+b,0):null;
function series(cards,field){
 if(!cards.length)return [];
 return cards[0][field].map((_,i)=>{
  const values=cards.map(c=>c[field][i]);
  // Net sales are additive even when one marketplace has no report.
  // sum([]) stays unknown. Keep the existing common-day rule for orders.
  return sum(field==='sales'?values.filter(v=>v!=null):values);
 });
}
function stats(points){
 const known=points.filter(v=>v!=null);
 const total=sum(known);
 return {total,count:known.length,rate:known.length?total/known.length:null};
}
export function accountNames(accounts){
 const names=new Map();
 for(const market of Object.keys(marketNames)){
  const list=accounts.filter(a=>a.market===market).sort((a,b)=>a.id.localeCompare(b.id));
  const brand=market==='wb'?'Wildberries':'Ozon';
  list.forEach((a,i)=>names.set(a.id,{...a,display:list.length>1?brand+' · Кабинет '+(i+1):brand}));
 }
 return names;
}
export function metrics(cards,mode='orders'){
 const sales=series(cards,'sales'),orders=series(cards,'orders');
 const sold=stats(sales),ordered=stats(orders);
 const points=mode==='orders'?orders:sales;
 const active=mode==='orders'?ordered:sold;
 const stock=sum(cards.map(c=>c.stock));
 const channels={};
 for(const market of Object.keys(marketNames)){
  const subset=cards.filter(c=>c.market===market);
  if(!subset.length)continue;
  const perMarket=series(subset,mode);
  const measured=mode==='sales'?perMarket:perMarket.map((v,i)=>points[i]==null?null:v);
  channels[market]={points:perMarket,...stats(measured)};
 }
 return {sales,orders,sold,ordered,channels,stock,points,active,mode,rate:active.rate,
  ozon:channels.ozon?.rate??null,wb:channels.wb?.rate??null,
  cover:stock!=null&&active.total>0?Math.floor(stock*active.count/active.total):null};
}
export function productLink(card){
 if(card.market==='wb')return 'https://www.wildberries.ru/catalog/'+encodeURIComponent(card.id)+'/detail.aspx';
 return card.sku?'https://www.ozon.ru/product/'+encodeURIComponent(card.sku)+'/':null;
}
