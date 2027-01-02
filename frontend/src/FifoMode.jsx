import React,{useEffect,useMemo,useState} from 'react';
import {financeHistory,priceReport} from './fifo-finance.mjs';
import './fifo.css';

export function useFifoMode(account,market,report,previous,costs){
 const [enabled,toggle]=useState(false),[state,set]=useState({});
 const end=market==='wb'?report?.end:report?.effective_to||report?.to;
 useEffect(()=>{
  if(!enabled||!end||!account)return;
  const controller=new AbortController();
  set({});
  async function get(path){
   const res=await fetch('/api'+path,{signal:controller.signal,credentials:'same-origin'});
   if(!res.ok)throw Error('Не удалось загрузить историю FIFO.');
   return res.json();
  }
  financeHistory(get,account,market,end).then(index=>{if(!controller.signal.aborted)set({index,report,account})})
   .catch(e=>{if(!controller.signal.aborted)set({error:e.message,report,account})});
  return ()=>controller.abort();
 },[enabled,account,market,end,report]);
 const index=enabled&&report===state.report&&account===state.account?state.index:null;
 const current=useMemo(()=>priceReport(index,market,report,costs),[index,market,report,costs]);
 const prior=useMemo(()=>priceReport(index,market,previous,costs),[index,market,previous,costs]);
 const error=state.report===report&&state.error||current?.error;
 const control=<div className="fifo-mode">
  <span>Себестоимость продаж</span>
  <div>{['Вручную','FIFO по датам'].map((name,i)=><button type="button" key={name}
   aria-pressed={enabled===!!i} onClick={()=>toggle(!!i)}>{name}</button>)}</div>
  {enabled&&<small role="status">{error||(!current?'Расчёт по партиям…':
   (current.partial||prior?.partial?'Предварительно · неполная или оперативная история. ':'')+
   'По дневным продажам за вычетом возвратов'+(market==='ozon'?' и с учётом ФФ':'')+
   ' · В день смены партии сумма делится по количеству'+(prior?.error?' · Сравнение FIFO недоступно':'') )}</small>}
 </div>;
 return {control,enabled,current,prior,cogs:enabled?current?.total??null:undefined,
  previousCogs:enabled?prior?.total??null:undefined};
}
