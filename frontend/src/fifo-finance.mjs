import {fifo} from './fifo.mjs';
import {marketNames,closedRange} from './catalog.mjs';

export const sortLots=(a,b)=>a.receivedOn.localeCompare(b.receivedOn)||a.created.localeCompare(b.created)||a.id.localeCompare(b.id)||a.line.localeCompare(b.line);

export async function financeHistory(get,account,market,end){
 const {items,revision}=await get('/catalog/fifo-lots');
 const lots=items.filter(x=>x.actual?.good>0&&x.receivedOn<=end).sort(sortLots);
 const groups=new Map();
 for(const lot of lots){
  if(!groups.has(lot.product))groups.set(lot.product,{lots:[],history:[]});
  groups.get(lot.product).lots.push(lot);
 }
 if(end>closedRange(1).to)throw Error('Для FIFO выберите завершённые дни.');
 const result=new Map();
 const shift=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10);
 for(let start=lots[0]?.receivedOn;start&&start<=end;start=shift(start,366)){
  const to=shift(start,365)<end?shift(start,365):end;
  const data=await get('/catalog?date_from='+start+'&date_to='+to);
  if(data.revision!==revision)throw Error('Изменились связи товаров. Повторите расчёт.');
  const cards=new Map(),products=new Map(data.products.map(p=>[p.id,p]));
  for(const c of data.cards){
   if(!cards.has(c.group))cards.set(c.group,[]);
   cards.get(c.group).push(c);
  }
  for(const [id,group] of groups){
   const linked=cards.get(id)||[];
   const match=linked.find(c=>c.account===account&&c.market===market);
   if(!match)continue;
   const code=String(market==='wb'?match.id:match.sku);
   if(result.has(code)&&result.get(code)!==group)throw Error('Повторная привязка товара '+code);
   result.set(code,group);
   if(products.get(id)?.markets.length>linked.length)group.partial=true;
   const live=new Set(data.accounts.filter(a=>linked.some(c=>c.account===a.id)).flatMap(a=>a.provisional||[]));
   data.days.forEach((day,i)=>{
    if(day<group.lots[0].receivedOn)return;
    const sales={};
    if(live.has(day))group.partial=true;
    for(const c of linked){
     const key=marketNames[c.market],q=c.sales[i];
     if(q==null)group.partial=true;
     else sales[key]=(sales[key]||0)+q;
    }
    group.history.push({day,sales});
   });
  }
 }
 for(const group of result.values()){
  try{group.daily=fifo(group.lots,group.history).daily}
  catch(e){group.error=e.message}
 }
 return result;
}

export function priceReport(index,market,report,costs={},rules=[]){
 if(!report||!index)return null;
 const wb=market==='wb',channel=marketNames[market];
 const from=wb?report.start:report.since,to=wb?report.end:report.effective_to||report.to;
 const quantities=new Map(),amounts=new Map(),adjusted=new Set();
 for(const row of (wb?report.items:report.products)||[]){
  const code=String(wb?row.nmId:row.sku);
  quantities.set(code,(quantities.get(code)||0)+Number((wb?row.quantity:row.sales_quantity)||0));
 }
 if(!wb&&report.metrics?.sales_quantity!==[...quantities.values()].reduce((s,n)=>s+n,0))
  return {error:'Не все продажи распределены по SKU.'};
 let cents=0,partial=false;
 for(const code of new Set([...index.keys(),...quantities.keys()])){
  const group=index.get(code),qty=quantities.get(code)||0;
  if(!group&&!qty)continue;
  const prices=rules.filter(r=>r.code===code&&r.start<=to&&r.end>=from);
  const fixed=prices.find(r=>r.start<=from&&r.end>=to);
  const fee=wb?0:Math.round(qty*Number(costs[code]?.fulfillment||0)*100);
  let subtotal=fee;
  if(!group||group.lots[0].receivedOn>to||group.error){
   if(!qty&&!group?.error)continue;
   if(!fixed)return {error:group?.error?code+' · '+group.error:'Нет принятой партии для артикула '+code};
   subtotal+=fixed.cents*qty;
   adjusted.add(code);
  }else{
   const days=group.daily.filter(r=>r.day>=from&&r.day<=to&&r.sales[channel]);
   if(days.reduce((s,r)=>s+r.sales[channel],0)!==qty)return {error:'Количество расходится с отчётом по артикулу '+code};
   for(const day of days){
    const price=prices.find(r=>r.start<=day.day&&r.end>=day.day);
    if(price){
     subtotal+=price.cents*day.sales[channel];
     adjusted.add(code);
    }else{
     if(group.partial)partial=true;
     subtotal+=day.channels[channel];
    }
   }
  }
  amounts.set(code,subtotal/100);
  cents+=subtotal;
 }
 return {total:cents/100,amounts,partial,adjusted};
}
