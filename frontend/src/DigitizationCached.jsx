import AnalyticsExport from "./AnalyticsExport";
import DigitizationPeriodPicker from './DigitizationPeriodPicker';
import {DigitizationPage, DigitizationPeriodCard, useReportComparison} from './DigitizationLayout';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {RefreshCw,Database, AlertTriangle, CircleCheck, Clock3} from 'lucide-react';
import Digitization from './Digitization';
import OzonRetryStatus from './OzonRetryStatus';
import {isOzonRetryWaiting} from './ozon-retry-status.mjs';
import {getDigitizationPeriod, shouldAutoLoadDigitization} from './digitization-period.mjs';

const dateTime=v=>v?new Date(v).toLocaleString('ru-RU'):'—';
function emptyPeriod(first,last){
 return {
  available:false,at:null,since:first,to:last,effective_to:null,metrics:null,components:{},
  operation_types:[],products:[],warnings:[],methodology:'Локальных дневных данных для этого периода пока недостаточно.'
 };
}

export default function DigitizationCached({state,digi,act}){
 const [showComparisons,toggleComparison]=useReportComparison(state?.client_id||'local');
 const defaults=useMemo(()=>getDigitizationPeriod(30),[]);
 const maxClosedDay=useMemo(()=>getDigitizationPeriod(1).to,[]);
 const [dateFrom,setDateFrom]=useState(defaults.from);
 const [dateTo,setDateTo]=useState(defaults.to);
 const [periodDigi,setPeriodDigi]=useState(null);
 const [cacheState,setCacheState]=useState({
  key:null,loading:true,hit:false,daily:false,updatedAt:null,error:'',coverage:{}
 });
 const [autoLoad,setAutoLoad]=useState({key:null,phase:'idle',error:''});
 const attemptedSync=useRef(new Set());
 const pendingSync=useRef(new Set());
 const [minuteTick,setMinuteTick]=useState(0);
 const invalid=Boolean(dateFrom&&dateTo&&dateFrom>dateTo);
 const periodKey=[state?.account_id||'',dateFrom,dateTo].join('|');

 useEffect(()=>{
  const timer=setInterval(()=>setMinuteTick(value=>value+1),60000);
  return()=>clearInterval(timer);
 },[]);

 useEffect(()=>{
  if(!state||!dateFrom||!dateTo||invalid)return;
  let live=true;
  const timer=setTimeout(async()=>{
   setCacheState(s=>({...s,key:periodKey,loading:true,error:''}));
   try{
    const q=new URLSearchParams({date_from:dateFrom,date_to:dateTo});
    const response=await fetch('/api/digitization?'+q,{credentials:'same-origin'});
    const data=await response.json();
    if(!response.ok)throw new Error(data.detail||'Не удалось открыть локальные данные периода.');
    if(!live)return;
    const coverage=data.cache||{};
    const daily=coverage.source==='sqlite-daily';
    if(data.available){
     setPeriodDigi(data);
     setCacheState({
      key:periodKey,loading:false,hit:true,daily,updatedAt:coverage.updated_at||data.at||null,
      error:'',coverage
     });
    }else{
     setPeriodDigi(null);
     setCacheState({key:periodKey,loading:false,hit:false,daily:false,updatedAt:coverage.updated_at||null,error:'',coverage});
    }
   }catch(error){
    if(live){
     setPeriodDigi(null);
     setCacheState({key:periodKey,loading:false,hit:false,daily:false,updatedAt:null,error:error.message||'Ошибка локальной базы.',coverage:{}});
    }
   }
  },120);
  return()=>{live=false;clearTimeout(timer)};
 },[state?.account_id,state?.client_id,dateFrom,dateTo,invalid,digi?.at,state?.job?.running]);

 const loadCalendarMissing=useCallback(async({from,to})=>{
  if(!state?.client_id)return [];
  const q=new URLSearchParams({date_from:from,date_to:to});
  const response=await fetch('/api/digitization?'+q,{credentials:'same-origin'});
  const data=await response.json();
  if(!response.ok)throw new Error(data.detail||'Не удалось проверить локальные дни.');
  return data.cache?.missing_days||[];
 },[state?.account_id,state?.client_id]);

 // SQLite is checked first; one automatic request fills only eligible missing
 // days. Remember the attempt for this visit so an Ozon error cannot trigger
 // an infinite retry loop. A later visit can retry naturally.
 useEffect(()=>{
  if(!state?.account_id||state.job?.running||invalid||cacheState.key!==periodKey||cacheState.loading)return;
  if(!shouldAutoLoadDigitization(cacheState.coverage))return;
  if(attemptedSync.current.has(periodKey)||pendingSync.current.has(periodKey))return;
  pendingSync.current.add(periodKey);
  setAutoLoad({key:periodKey,phase:'starting',error:''});
  act('/digitization/sync',{date_from:dateFrom,date_to:dateTo})
   .then(result=>{
    pendingSync.current.delete(periodKey);
    if(result?.started===true){
     attemptedSync.current.add(periodKey);
     setAutoLoad({key:periodKey,phase:'started',error:''});
    }else if(result?.status===409){
     // Another job is running. Try again once that job finishes.
     setAutoLoad({key:periodKey,phase:'idle',error:''});
    }else{
     attemptedSync.current.add(periodKey);
     setAutoLoad({key:periodKey,phase:'error',error:result?.error||'Не удалось автоматически запустить загрузку.'});
    }
   })
   .catch(error=>{
    pendingSync.current.delete(periodKey);
    attemptedSync.current.add(periodKey);
    setAutoLoad({key:periodKey,phase:'error',error:error.message||'Ошибка автозагрузки.'});
   });
 },[state?.account_id,state?.job?.running,invalid,cacheState,periodKey,minuteTick]);

 const active=periodDigi||emptyPeriod(dateFrom,dateTo);
 const missing=cacheState.key===periodKey?(cacheState.coverage?.missing_days||[]):[];
 const yesterday=getDigitizationPeriod(1).to;
 const waitingForYesterday=missing.includes(yesterday);
 const autoEligible=shouldAutoLoadDigitization(cacheState.coverage);
 const autoPhase=autoLoad.key===periodKey?autoLoad.phase:'idle';
 const automaticBusy=autoPhase==='starting'||(autoPhase==='started'&&state?.job?.running);
 const requested=Number(cacheState.coverage?.requested_days||0);
 const available=Number(cacheState.coverage?.available_days||0);
 const legacy=cacheState.coverage?.source==='legacy-period';

 const rateLimitWaiting=isOzonRetryWaiting(state?.job);
 let statusText='Локальных данных выбранного периода пока нет';
 if(cacheState.loading)statusText='Проверяем локальную базу SQLite…';
 else if(automaticBusy)statusText='Автоматически загружаем отсутствующие дни из Ozon…';
 else if(state?.job?.running&&autoEligible)statusText='Ожидаем завершения текущей загрузки…';
 else if(legacy)statusText='Старый снимок периода · обновляем дневную базу автоматически';
 else if(cacheState.daily)statusText=available+' из '+requested+' дн.';
 else if(available>0)statusText='Локально: '+available+' из '+requested+' дней · не хватает '+missing.length;

 return <DigitizationPage period={<DigitizationPeriodCard compare={showComparisons} onCompare={toggleComparison}
   download={<AnalyticsExport accountId={state?.account_id} getContext={()=>{
   let settings={};try{settings=JSON.parse(localStorage.getItem('isk-digitization-settings-'+state.client_id)||'{}')}catch{}
   return {date_from:dateFrom||undefined,date_to:dateTo||undefined,finance_settings:{taxRate:settings?.taxRate??6}};
  }}/>} status={
    <div title={cacheState.updatedAt?'Обновлено '+dateTime(cacheState.updatedAt):undefined} className={'digitization-cache-status '+(rateLimitWaiting?'ozon-retry-wait':cacheState.loading||automaticBusy?'loading':cacheState.daily?'hit':legacy?'legacy':'miss')}>
     {rateLimitWaiting?<Clock3 size={16}/>:cacheState.loading||automaticBusy?<span className="modern-loader-ring" aria-hidden="true"/>:cacheState.daily?<CircleCheck size={15}/>:<Database size={15}/>}
     {rateLimitWaiting?<OzonRetryStatus retryAt={state.job.retry_at}/>:<span>{statusText}</span>}
    </div>
   }>
     <DigitizationPeriodPicker period={{from:dateFrom,to:dateTo}} initialPreset={30}
      onChange={({from,to})=>{setDateFrom(from);setDateTo(to);}}
      loadMissingDays={loadCalendarMissing} coverageVersion={state?.job?.running}/>
     <button
      type="button"
      className="primary digitization-refresh" aria-label="Пересверить период" title="Пересверить период"
      disabled={!state||state.job?.running||invalid||!dateFrom||!dateTo||dateFrom>maxClosedDay}
      onClick={()=>act('/digitization/sync',{date_from:dateFrom,date_to:dateTo,reconcile:true})}
     ><RefreshCw size={16}/><span>Пересверить период</span></button>
   </DigitizationPeriodCard>}>

  {invalid&&<div className="notice warning digitization-cache-notice"><AlertTriangle size={18}/>Дата окончания не может быть раньше даты начала.</div>}
  {cacheState.error&&<div className="notice warning digitization-cache-notice"><AlertTriangle size={18}/>{cacheState.error}</div>}
  {autoPhase==='error'&&<div className="notice warning digitization-cache-notice"><AlertTriangle size={18}/>{autoLoad.error}</div>}
  {!invalid&&!cacheState.loading&&!cacheState.hit&&<section className="panel digitization-cache-empty">
   <Database size={28}/><div><h3>{automaticBusy?'Загружаем данные из Ozon':'Не хватает локальных дней'}</h3>
    {automaticBusy&&<p>Загружаем только отсутствующие дни. Данные появятся здесь после завершения.</p>}
    {waitingForYesterday&&!autoEligible&&<p>Данные за вчера автоматически загрузятся после 08:00 по Москве.</p>}
    {!automaticBusy&&autoEligible&&autoPhase!=='error'&&<p>При отсутствии данных ИСК автоматически запрашивает их из Ozon.</p>}
   </div>
  </section>}

  {!invalid&&cacheState.hit&&<div className="digitization-content"><Digitization showComparisons={showComparisons} state={state} digi={active} act={act} autoLoadComparisons={cacheState.daily}/></div>}

 </DigitizationPage>;
}
