import React,{useEffect,useState} from 'react';
import {Calculator,RefreshCw} from 'lucide-react';
import {closedRange,marketNames,num} from './catalog.mjs';
import {displayDate,moscowToday} from './market/receipt.mjs';
import {financeHistory} from './fifo-finance.mjs';
import {combinedFinance,itemFinance} from './product-finance.mjs';
import './productFinance.css';

const money=n=>n==null?'—':num(n/100)+' ₽';
const pct=n=>n==null?'—':num(n)+' %';
const labels={
 units:'Продано, шт.',revenue:'Выручка',discount:'Баллы за скидки',gross:'Реализация',cogs:'Себестоимость',commission:'Комиссия',
 acquiring:'Эквайринг',delivery:'Логистика',storage:'Хранение',ads:'Реклама',
 processing:'Приёмка',penalties:'Штрафы',other:'Прочие удержания',adjustments:'Поправка к перечислению',
 compensation:'Компенсации',tax:'Налог УСН',profit:'Чистая прибыль',margin:'Маржинальность',
 roi:'ROI',perUnit:'Прибыль на 1 шт.',foreign:'Комиссия за выкуп'
};
const optional=['penalties','processing','other','adjustments','compensation'];
const format=(key,value)=>key==='units'?num(value):['margin','roi'].includes(key)?pct(value):money(value);
const tone=n=>n<0?'negative':n>0?'positive':'';
const path=card=>'/catalog/finance/'+card.market+'/'+encodeURIComponent(card.account);
function taxRate(account){
 try{return Number(JSON.parse(localStorage.getItem('isk-digitization-settings-'+account.label))?.taxRate??6)}
 catch{return 6}
}

function Breakdown({rows}){
 return <details className="pf-method"><summary>Как рассчитана прибыль</summary>
  <p>Из реализации вычитаем себестоимость, удержания и налог. Учитываем компенсации. Маржинальность считаем от реализации, ROI — от себестоимости продаж.</p>
  {rows.map(r=><div key={r.market}>
   <strong>{marketNames[r.market]} · УСН {pct(r.rate)} · {r.adjusted?'FIFO с корректировкой':'FIFO'}</strong>
   <p>{r.market==='wb'?'Поправка сводит реализацию за вычетом комиссии и эквайринга к сумме за товар в отчёте WB. Реклама показана только по распознанным удержаниям.':
    'Реализация включает баллы за скидки. В себестоимости учтён фулфилмент. Реклама включает продвижение с оплатой за заказ.'}</p>
   {Object.keys(r.shared).length>0&&<>
    <p>Общие начисления и разницу с итогами отчёта распределяем пропорционально реализации товаров с положительной суммой продаж.</p>
    {Object.entries(r.shared).map(([k,v])=><div key={k}><span>{labels[k]}</span><b>{money(v)}</b></div>)}
   </>}
  </div>)}
  <p>Отдельные операционные расходы бизнеса в расчёт не входят.</p>
 </details>;
}

function Summary({rows,total}){
 const shared=rows.some(r=>Object.keys(r.shared).length);
 const estimated=shared||rows.some(r=>r.partial);
 return <>
  {total&&<div className="pf-totals">
   {[['profit',estimated?'Прибыль · оценка':'Чистая прибыль'],['margin','Маржинальность'],['roi','ROI']].map(([key,title])=>
    <div key={key}>{title}<b className={tone(total[key])}>{format(key,total[key])}</b></div>)}
  </div>}
  <div className="pf-scroll"><table aria-label="Финансы по маркетплейсам">
   <thead><tr><th>Показатель</th>{rows.map(r=><th key={r.market}><span className={'cat-market '+r.market}>{marketNames[r.market]}</span></th>)}</tr></thead>
   <tbody>{Object.entries(labels).filter(([k])=>k!=='foreign'&&(!['discount','gross'].includes(k)||rows.some(r=>r.discount))&&(!optional.includes(k)||rows.some(r=>r[k]))).map(([k,label])=>
    <tr key={k} className={k==='profit'?'pf-profit':''}><th scope="row">{label}</th>
     {rows.map(r=>{
      const value=r.market==='wb'&&((k==='ads'&&!r.ads)||k==='discount')?null:r[k]===undefined?0:r[k];
      return <td key={r.market} className={['profit','margin','roi','perUnit'].includes(k)?tone(value):''}>
       {r.shared[k]&&<span className="pf-dot" aria-label="Включена доля общих начислений"/>}{format(k,value)}
      </td>})}
    </tr>)}</tbody>
  </table></div>
  {shared&&<small><span className="pf-dot"/>Включена доля общих начислений по реализации</small>}
  <Breakdown rows={rows}/>
 </>;
}

export default function ProductFinance({api,item,accounts,days}){
 const [period,choose]=useState('catalog'),[attempt,retry]=useState(0);
 const [state,set]=useState(null),[busy,wait]=useState(false),[error,fail]=useState('');
 const monthStart=moscowToday().slice(0,7)+'-01';
 const lastMonth=new Date(Date.parse(monthStart)-86400000).toISOString().slice(0,10);
 const {from,to}=period==='catalog'?{from:days[0],to:days.at(-1)}:period==='month'?
  {from:lastMonth.slice(0,7)+'-01',to:lastMonth}:closedRange(Number(period));
 const query='?date_from='+from+'&date_to='+to;
 const cards=item.cards;
 useEffect(()=>{
  let active=true,timer;
  const cache=new Map();
  const get=url=>{
   if(!cache.has(url))cache.set(url,api(url));
   return cache.get(url);
  };
  async function load(card){
   try{
    const data=await api(path(card)+query);
    if(!data.report)return {...data,card};
    const [index,rules]=await Promise.all([financeHistory(get,card.account,card.market,to),
     get('/accounts/'+card.market+'/'+encodeURIComponent(card.account)+'/fifo-overrides')]);
    return {card,row:itemFinance(data,card,index,rules,taxRate(accounts.get(card.account)))};
   }catch(e){return {card,error:e.message}}
  }
  async function refresh(previous=[]){
   const results=await Promise.all(cards.map((card,i)=>previous[i]?.row?previous[i]:load(card)));
   if(!active)return;
   set({query,results});
   if(results.some(s=>s.running&&s.details))timer=setTimeout(()=>refresh(results),4000);
  }
  set(null);fail('');
  refresh();
  return ()=>{active=false;clearTimeout(timer)};
 },[cards,accounts,api,query,to,attempt]);
 async function sync(card){
  wait(true);fail('');
  try{await api(path(card)+'/details'+query,{});retry(n=>n+1)}
  catch(e){fail(e.message)}
  finally{wait(false)}
 }
 const results=state?.query===query?state.results:null;
 const rows=results?.flatMap(s=>s.row?[s.row]:[])||[];
 const disconnected=item.markets?.length>cards.length;
 const total=!disconnected&&rows.length===cards.length?combinedFinance(rows):null;
 return <section className="pf">
  <div className="pf-tools">
   <span><Calculator size={15}/>{displayDate(from)} — {displayDate(to)}</span>
   <select aria-label="Период финансов" value={period} onChange={e=>choose(e.target.value)}>
    <option value="catalog">Период каталога</option><option value="month">Прошлый месяц</option>
    {[7,14,30,90].map(n=><option key={n} value={n}>{n} дн.</option>)}
   </select>
   <button aria-label="Пересчитать финансы" disabled={busy||!results} onClick={()=>retry(n=>n+1)}><RefreshCw size={14}/></button>
  </div>
  {!results&&<small role="status">Считаем прибыль…</small>}
  {disconnected&&<small className="cat-partial">Нет данных одной из связанных площадок.</small>}
  {results?.map(({card,row,details,missing,running,loading_details,error})=>{
   const note=row?.error||error||(row?.partial?'Предварительно · неполная история':'');
   if(!details&&!missing&&!note)return null;
   return <div key={card.key} className="pf-alert" role="status">
    <strong>{marketNames[card.market]}</strong>
    {missing>0&&<span>Нет закрытых отчётов за {missing} дн. Проверьте «Оцифровку».</span>}
    {note&&<span>{note}</span>}
    {details>0&&(running?<span>{loading_details?'Загружаем детализацию WB…':'Ждём завершения обновления кабинета…'}</span>:
     <button disabled={busy} onClick={()=>sync(card)}>Загрузить детализацию WB за {details} дн.</button>)}
   </div>
  })}
  {error&&<small role="alert">{error}</small>}
  {rows.length>0&&<Summary rows={rows} total={total}/>}
 </section>;
}
