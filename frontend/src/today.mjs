import {accountNames,closedRange,groups} from './catalog.mjs';
import {financeHistory} from './fifo-finance.mjs';
import {accountFinance,taxRate} from './product-finance.mjs';

export const yesterday=now=>closedRange(1,now).to;

export function dailySummary(accounts){
 const ready=accounts.length>0&&accounts.every(a=>Number.isSafeInteger(a.profit));
 const profit=ready?accounts.reduce((sum,a)=>sum+a.profit,0):null;
 const partial=accounts.some(a=>a.partial);
 const complete=ready&&!partial&&!accounts.some(a=>a.incomplete);
 const losses=accounts.flatMap(a=>a.losses||[]).sort((a,b)=>a.profit-b.profit||a.name.localeCompare(b.name,'ru'));
 return {accounts,profit,partial,complete,losses};
}

export async function todayReport(api,day){
 // Both marketplaces use the same lots and cross-market sales history.
 const requests=new Map();
 function get(path){
  if(!requests.has(path))requests.set(path,api(path));
  return requests.get(path);
 }
 const query='?date_from='+day+'&date_to='+day;
 const catalog=await get('/catalog'+query);
 const items=groups(catalog.cards,catalog.products);
 const accounts=[...accountNames(catalog.accounts).values()].sort((a,b)=>b.market.localeCompare(a.market));
 const cards=new Map();
 for(const item of items)for(const card of item.cards){
  const key=card.market+':'+card.account+':'+(card.market==='wb'?card.id:card.sku);
  cards.set(key,item);
 }
 async function collect(account){
  const {market,id,display}=account;
  const summary={market,id,display};
  const key=market+'/'+encodeURIComponent(id);
  try{
   const data=await get('/catalog/finance/'+key+query);
   if(!data.report){
    const reason=data.error||(data.details?'Нужна детализация WB в разделе «Товары»':'Ждём отчёт за вчера');
    return {...summary,reason};
   }
   const [index,rules,lots]=await Promise.all([
    financeHistory(get,id,market,day),get('/accounts/'+key+'/fifo-overrides'),get('/catalog/fifo-lots')
   ]);
   if(lots.revision!==catalog.revision)throw Error('Связи товаров изменились. Обновите сводку.');
   const result=accountFinance(data,market,index,rules,taxRate(account));
   const losses=result.losses.map(loss=>{
    const item=cards.get(market+':'+id+':'+loss.code);
    const url=item?'/products?'+new URLSearchParams({product:item.id,tab:'finance',day}):null;
    return {...loss,market,account:id,display,name:item?.name||'Артикул '+loss.code,url};
   });
   return {...summary,...result,losses};
  }catch(e){return {...summary,reason:e.message||'Не удалось рассчитать прибыль'}}
 }
 return dailySummary(await Promise.all(accounts.map(collect)));
}
