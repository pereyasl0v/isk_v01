import {closedRange,marketNames} from './catalog.mjs';

const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);

// Use the entire history, independently of the period and marketplace filters.
export async function loadLedger(api,id){
 const {items}=await api('/catalog/purchases/'+encodeURIComponent(id));
 const end=closedRange(1).to;
 const rows=items.filter(r=>r.actual?.good>0&&r.receivedOn<=end)
  .sort((a,b)=>a.receivedOn.localeCompare(b.receivedOn)||a.created.localeCompare(b.created)||a.id.localeCompare(b.id)||a.line.localeCompare(b.line));
 if(!rows.length)return null;
 const history=[],missing={},live=new Set();
 let version;
 for(let from=rows[0].receivedOn;from<=end;from=shift(from,366)){
  const to=shift(from,365)<end?shift(from,365):end;
  const data=await api('/catalog?date_from='+from+'&date_to='+to);
  if(version!=null&&version!==data.revision)throw Error('Связи изменились. Откройте вкладку заново.');
  version=data.revision;
  const product=data.products.find(p=>p.id===id);
  if(!product)throw Error('Товар больше не доступен.');
  const cards=data.cards.filter(c=>c.group===id);
  if(!cards.length)missing['Нет доступных карточек']=(missing['Нет доступных карточек']||0)+data.days.length;
  else if(product.markets.length>cards.length)missing['Недоступна связанная карточка']=(missing['Недоступна связанная карточка']||0)+data.days.length;
  for(const a of data.accounts){
   if(cards.some(c=>c.account===a.id))for(const day of a.provisional||[])live.add(day);
  }
  data.days.forEach((day,i)=>{
   const sales={};
   for(const c of cards){
    const qty=c.sales[i],label=marketNames[c.market];
    if(qty==null)missing[label]=(missing[label]||0)+1;
    else sales[label]=(sales[label]||0)+qty;
   }
   history.push({day,sales});
  });
 }
 return {...fifo(rows,history),end,missing,live:live.size};
}

// One shared queue. Daily reports already net out returns. A negative day
// rolls back the tail of consumed units; the source has no original lot ID.
export function fifo(rows,history){
 const lots=rows.map(r=>({...r,remaining:0,events:[]}));
 let next=0,accepted=0,sold=0;
 const totals={},daily=[];
 for(const {day,sales} of history){
  while(next<lots.length&&lots[next].receivedOn<=day){
   const lot=lots[next++];
   lot.remaining=lot.actual.good;
   accepted+=lot.remaining;
  }
  let net=0;
  for(const [market,qty] of Object.entries(sales)){
   if(!Number.isSafeInteger(qty))throw Error('Проверьте количество в отчёте за '+day);
   totals[market]=(totals[market]||0)+qty;
   net+=qty;
  }
  sold+=net;
  if(sold>accepted||sold<0)throw Error('Расхождение на '+day.split('-').reverse().join('.')+
   ' · принято '+accepted+' шт., продажи за вычетом возвратов '+sold+' шт. Проверьте приёмки и отчёты.');
  const units=net,parts=[];
  const step=net>0?1:-1;
  for(let i=step===1?0:next-1;net!==0;i+=step){
   const lot=lots[i];
   const qty=step===1?Math.min(net,lot.remaining):Math.max(net,lot.remaining-lot.actual.good);
   if(!qty)continue;
   const price=lot.actual.costPerUnit;
   if(!Number.isFinite(price)||price<0)throw Error('Нет цены приёмки '+lot.receivedOn);
   // Round cumulative consumption rather than unit prices. The final unit
   // accounts for the exact invoice total, even for fractional kopecks.
   const used=lot.actual.good-lot.remaining;
   const cents=Math.round((used+qty)*price*100)-Math.round(used*price*100);
   parts.push({name:lot.name,receivedOn:lot.receivedOn,qty,price,cents});
   lot.remaining-=qty;
   net-=qty;
   lot.events.push({day,qty,balance:lot.remaining,cents});
  }
  if(!Object.values(sales).some(Boolean))continue;
  const cents=parts.reduce((s,p)=>s+p.cents,0);
  // Only net units are available. Opposing movements with zero net are
  // valued equally on both sides at the last consumed price.
  const price=units?cents/units/100:
   (lots.slice(0,next).reverse().find(l=>l.remaining<l.actual.good)||lots[0]).actual.costPerUnit;
  const wb=Math.round((sales.WB||0)*price*100);
  daily.push({day,sales,units,cents,parts,channels:{WB:wb,Ozon:cents-wb}});
 }
 return {lots,daily,totals,accepted,sold,balance:accepted-sold,
  current:lots.find(l=>l.remaining>0)?.actual.costPerUnit,
  value:lots.reduce((sum,l)=>sum+l.remaining*l.actual.costPerUnit,0)};
}
