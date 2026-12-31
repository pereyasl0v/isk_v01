import {previousPeriodRange} from './digitization-comparison.mjs';
import {useSearchParams} from 'react-router-dom';
import {wbCatalogProducts} from './wb-product-catalog.mjs';
import MarketplaceHistory from './MarketplaceHistory';
import {wbOrderHistory,wbOrderStatusLabel,wbHistorySummary,wbOrderDate} from './wb-order-history.mjs';
import OverviewHeader from './OverviewHeader';
import Finance from './WbFinance';
import {getDigitizationPeriod} from './digitization-period.mjs';
import DigitizationPeriodPicker from './DigitizationPeriodPicker';
import WbSupplyPlan from './WbSupplyPlan';
import StockInventoryLayout from './StockInventoryLayout';
import {DigitizationPage, DigitizationPeriodCard} from './DigitizationLayout';
import {useCallback, useEffect, useRef, useState} from 'react';
import {Boxes, CircleCheck, Database, Package, RefreshCw, Truck, Warehouse} from 'lucide-react';
import {WB_ACTIVITY_REFRESH_MS, wbActivityFresh, wbAccountPeriod, wbOverviewPeriod} from './wb-overview-period.mjs';
import {salesSelectionWindow} from './sales-chart-range.mjs';

const format = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
const number = value => value == null ? '—' : format.format(value);
const dateFormat = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Moscow'});

function initialPeriod(section) {
 const today = new Date();
 if (section === 'finance') {
  const to = getDigitizationPeriod(1,today).to;
  return {from: to.slice(0, 7) + '-01', to};
 }
 return {from: dateFormat.format(new Date(today.getTime() - 14 * 86400000)),
         to: dateFormat.format(new Date(today.getTime() - 86400000))};
}

function WbOverview({activity, stocks, period, days, setDays, busy, Table, Card, SalesChart}) {
 const [sku,setSku] = useState('all');
 const [selectedRange,setSelectedRange] = useState(null);
 const sourceDays = activity?.days || [];
 const visible = sourceDays.filter(row=>row.date>=period.from&&row.date<=period.to);
 const point = row=>({date:row.date,ordered_units:row.orders,delivered_units:row.sales});
 const products = Object.entries({...activity?.articles,...stocks?.products})
  .map(([sku,name])=>({sku,name:`${name} · ${sku}`}));
 const itemRows = activity?.by_item || [];
 const chartWindow = {points:visible.map(point),from:visible[0]?.date,to:visible.at(-1)?.date};
 const range = salesSelectionWindow(chartWindow, selectedRange);
 const history=wbOrderHistory(activity,range,sku,stocks?.products);
 const stockRows = stocks?.rows || [];
 const total = (filter,key)=>stocks ? stockRows.filter(filter).reduce((sum,row)=>sum+row[key],0) : null;
 return <>
  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 my-6 overview-metrics">
   <Card label="Доступно на складах WB" value={total(r=>r.model==='FBW','quantity')} note="Единиц · FBW" icon={Boxes} to="/wb/stocks?model=FBW"/>
   <Card label="Доступно на складах продавца" value={total(r=>r.model==='FBS','quantity')} note="Единиц · FBS" icon={Warehouse} to="/wb/stocks?model=FBS"/>
   <Card label="В пути к покупателям" value={total(()=>true,'to_client')} note="Единиц" icon={Truck}/>
   <Card label="Товары" value={stocks||activity ? wbCatalogProducts({stocks,activity}).length : null} note="Карточек" icon={Package} to="/products"/>
  </div>
  <SalesChart data={{delivered_available:true,delivery_label:'Продано',by_sku:itemRows.map(row=>({...point(row),sku:row.nmId}))}}
   inv={{products}} period={days} setPeriod={setDays} chartWindow={chartWindow}
   externalRefresh showOrderRevenue={false} periodBusy={busy}
   sku={sku} setSku={setSku} selectedRange={selectedRange} setSelectedRange={setSelectedRange}/>
  <div className="mt-5"><MarketplaceHistory title="История заказов" entries={history} Table={Table}
   resetKey={[range.from,range.to,sku].join(':')} totalLabel="Заказы" summaryOptions={wbHistorySummary}
   statusLabel={wbOrderStatusLabel} searchPlaceholder="Номер заказа"
   schemeLabel="Модель продаж" allSchemesLabel="FBW и FBS" schemes={[["FBW","Только FBW"],["FBS","Только FBS"],["unknown","Модель не указана"]]}
   warning={!Array.isArray(activity?.history_orders)?'Детали заказов появятся после обновления истории WB.':activity?.order_feed_version!==1?'Сохранены данные старого API WB. Обновление загрузит полную Ленту заказов за доступные последние 31 день.':null}
   footnote="Заказы считаются по SRID, включая отменённые, по дате оформления. Статусы последних 31 дня загружаются из Ленты заказов WB; более ранняя история хранится в ИСК. Продажи на графике учитываются по дате события из статистики WB."
   columns={[["scheme","Модель",v=>v==='unknown'?'—':v],["number","Заказ"],["event_date","Создан",wbOrderDate],["status","Статус",wbOrderStatusLabel],["warehouse_name","Склад",v=>v||'—'],["items","Состав"],["units","Единиц",number]]}/></div>
 </>;
}

const wbStockModes=[['all','Все склады'],['FBW','Склады WB'],['FBS','Склады продавца']];
const wbStockColumns=[
 ['quantity','Доступно, ед.'],['model','Модель',String],['chrtId','ID размера',String],
 ['to_client','К покупателю, ед.'],['from_client','От покупателя, ед.'],
];

function WbStocks({stocks, articles, refresh, busy}) {
 const [params,setParams]=useSearchParams();
 const model=params.get('model');
 const mode=wbStockModes.some(([key])=>key===model)?model:'all';
 function setMode(next){
  const search=new URLSearchParams(params);
  if(next==='all')search.delete('model');
  else search.set('model',next);
  setParams(search,{replace:true,preventScrollReset:true});
 }
 const [query,setQuery]=useState('');
 const [only,setOnly]=useState(true);
 const groups=new Map();
 for(const row of stocks?.rows||[]){
  if(mode!=='all'&&mode!==row.model)continue;
  const group=groups.get(row.nmId)||{
   key:row.nmId,name:stocks.products?.[row.nmId]||articles[row.nmId],
   article:row.nmId,total:0,visible:[],
  };
  group.total+=row.quantity;
  if(!only||row.quantity>0){
   const warehouse=row.warehouse==='—'?null:row.warehouse;
   group.visible.push({...row,warehouse_name:warehouse||row.warehouse_id,
    rowKey:[row.model,row.warehouse_id||warehouse,row.chrtId].join(':')});
  }
  groups.set(row.nmId,group);
 }
 const search=query.trim().toLocaleLowerCase('ru-RU');
 const cards=[...groups.values()].filter(group=>group.visible.length>0&&
  [group.name,group.key,...group.visible.flatMap(row=>[row.warehouse_name,row.warehouse_id,row.chrtId])]
   .join(' ').toLocaleLowerCase('ru-RU').includes(search))
  .map(group=>{
   const known=group.visible.filter(row=>row.warehouse_name);
   return {...group,warehouseCount:known.length?
    new Set(known.map(row=>row.model+':'+(row.warehouse_id||row.warehouse_name))).size:null};
  });
 return <StockInventoryLayout title="Остатки Wildberries" mode={mode} modes={stocks?wbStockModes:[]}
  setMode={setMode} modeLabel="Склады Wildberries" query={query} setQuery={setQuery}
  only={only} setOnly={setOnly} onlyLabel="Только склады с доступным остатком"
  groups={cards} columns={wbStockColumns} updatedAt={stocks?.at} totalLabel="Доступно к продаже"
  emptyTitle={stocks?'Карточки не найдены':'Остатки пока не загружены'}
  emptyHelp={stocks?'Проверьте поиск и фильтры.':'Нажмите «Обновить», чтобы загрузить остатки и историю заказов WB.'}
  actions={<button type="button" className="primary wb-stock-refresh" disabled={busy}
   onClick={refresh} title="Обновить остатки и историю заказов">Обновить <RefreshCw size={16}/></button>}/>;
}

export default function WbAnalytics({section, accountId, api, Table, Card, Filter, SalesChart,analytics}) {
 const [period, setPeriod] = useState(() => section === 'overview' ? wbOverviewPeriod(14) : initialPeriod(section));
 const [days, setDays] = useState(14);
 const {data,busy}=analytics;
 const [localError, setError] = useState('');
 const error=localError||analytics.error;
 const [financeResult,setFinance]=useState(null);
 const [financeReload,setFinanceReload]=useState(0);
 const comparisonKey='isk-digitization-show-comparisons-wb-'+accountId;
 const [compare,setCompare]=useState(()=>{
  try{return localStorage.getItem(comparisonKey)!=='false'}catch{return true}
 });
 function toggleComparison(event){
  const checked=event.target.checked;
  setCompare(checked);
  try{localStorage.setItem(comparisonKey,String(checked))}catch{}
 }
 const financeAttempts=useRef(new Set());
 const running = Boolean(data?.job?.running);
 const overviewRefresh = useRef(null);
 const lastAutomaticAttempt = useRef(0);

 async function sync(kind, dates=period, refreshIfStale=false) {
  if(section==='overview'&&kind==='activity'&&dates===period){
   dates=wbOverviewPeriod(days);
   setPeriod(dates);
  }
  setError('');
  try {
   const result=await analytics.sync(kind,dates,refreshIfStale);
   if(result.error)setError(result.error);
   if(kind==='finance')setFinanceReload(value=>value+1);
  } catch (e) {
   setError(e.message);
  }
 }

 useEffect(()=>{
  if(section!=='finance'||!period.from||!period.to||period.from>period.to)return;
  let live=true;
  const read=dates=>api('/wb/accounts/'+accountId+'/finance?'+new URLSearchParams({date_from:dates.from,date_to:dates.to}));
  function fillMissing(snapshot,dates){
   const key=[accountId,dates.from,dates.to].join(':');
   if(busy||running||!snapshot.cache.eligible_missing_days.length||
      snapshot.cache.retry_at>Date.now()/1000||financeAttempts.current.has(key))return false;
   financeAttempts.current.add(key);
   sync('finance',dates);
   return true;
  }
  const timer=setTimeout(async()=>{
   let snapshot;
   try{snapshot=await read(period)}catch(e){if(live)setError(e.message);return}
   if(!live)return;
   const range=compare&&previousPeriodRange(snapshot.start,snapshot.end);
   setFinance({accountId,snapshot});
   if(fillMissing(snapshot,period)||!range)return;
   try{
    const previous=await read(range);
    if(!live)return;
    setFinance({accountId,snapshot,previous});
    fillMissing(previous,range);
   }catch(e){
    if(live)setFinance({accountId,snapshot,comparisonError:e.message});
   }
  },120);
  return()=>{live=false;clearTimeout(timer)};
 },[section,accountId,period.from,period.to,busy,running,financeReload,compare]);

 const loadCalendarMissing=useCallback(async({from,to})=>{
  const q=new URLSearchParams({date_from:from,date_to:to});
  const data=await api('/wb/accounts/'+accountId+'/finance?'+q);
  return [...(data.cache?.missing_days||[]),...(data.cache?.pending_days||[])];
 },[accountId,api]);

 overviewRefresh.current = () => {
  if(document.hidden||busy||running)return;
  const now=new Date();
  const dates=wbOverviewPeriod(days,now);
  setPeriod(previous=>previous.from===dates.from&&previous.to===dates.to?previous:dates);
  if((wbActivityFresh(data?.activity,dates,now)&&Array.isArray(data?.activity?.history_orders))||now.getTime()-lastAutomaticAttempt.current<WB_ACTIVITY_REFRESH_MS)return;
  lastAutomaticAttempt.current=now.getTime();
  sync('activity',dates,true);
 };
 useEffect(()=>{
  if(section!=='overview'||!data)return;
  let timer;
  const check=()=>{
   overviewRefresh.current();
   timer=setTimeout(check,WB_ACTIVITY_REFRESH_MS);
  };
  const dates=wbOverviewPeriod(days);
  const age=Date.now()-Date.parse(data.activity?.at);
  const delay=wbActivityFresh(data.activity,dates)&&Array.isArray(data.activity?.history_orders)?Math.max(0,WB_ACTIVITY_REFRESH_MS-age):0;
  timer=setTimeout(check,delay);
  const visible=()=>{if(!document.hidden)overviewRefresh.current();};
  document.addEventListener('visibilitychange',visible);
  return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',visible);};
 },[section,Boolean(data),data?.activity?.at,Array.isArray(data?.activity?.history_orders),running,days]);

 const lock = busy || running;
 const validPeriod = period.from && period.to && period.from <= period.to;
 const activity = data?.activity;
 function selectOverviewDays(value) {
  const next = wbOverviewPeriod(value);
  setDays(value);
  setPeriod(next);
  if (!lock && (!activity || activity.start > next.from || activity.end < next.to)) sync('activity',next);
 }
 if(section==='finance'){
  const snapshot=financeResult?.accountId===accountId?financeResult?.snapshot:null;
  const finance=snapshot?.start===period.from&&snapshot?.requested_end===period.to?snapshot:null;
  const cache=finance?.cache;
  const range=finance&&previousPeriodRange(finance.start,finance.end);
  const previous=compare&&range?financeResult.previous:null;
  const dateLabel=day=>day.split('-').reverse().join('.');
  const retryPrevious=previous?.cache?.eligible_missing_days?.length>0&&!cache?.eligible_missing_days?.length;
  return <DigitizationPage period={<DigitizationPeriodCard status={finance&&
   <div className={"digitization-cache-status "+(cache.complete?"hit":"miss")}>{cache.complete?<CircleCheck size={15}/>:<Database size={15}/>}
    <span>Внутренняя БД: {cache.available_days} из {cache.requested_days} дн.</span>
    {finance.at&&<small>обновлено {new Date(finance.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})}</small>}
   </div>}>
   <DigitizationPeriodPicker period={period} onChange={setPeriod} initialPreset="month"
    loadMissingDays={loadCalendarMissing} coverageVersion={String(running)+":"+financeReload}/>
    <button className="primary digitization-refresh" type="button" disabled={lock||!validPeriod||cache?.retry_at>Date.now()/1000}
     onClick={()=>sync('finance',retryPrevious?range:period)}>Загрузить недостающие дни <RefreshCw size={16}/></button>
  </DigitizationPeriodCard>}>
   {(error || cache?.error || data?.job?.error) && <p className="notice" role="alert">{error || cache?.error || data.job.error}</p>}
   {cache?.retry_at>Date.now()/1000&&<p className="muted mb-3">Повторная загрузка доступна после {new Date(cache.retry_at*1000).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} (МСК). Сохранённые данные доступны.</p>}
   {lock && <p className="notice" role="status">Загружаем недостающие отчёты WB. Сохранённые дни не запрашиваются повторно.</p>}
   {cache?.pending_days?.length>0&&<p className="notice">Нет полного отчёта WB за {cache.pending_days.length} дн. Опубликованные дни сохранены; ожидающие отчёты за последние 14 дней проверяются утром.</p>}
   {finance&&<div className="digitization-comparison-toolbar">
    <label className="digitization-comparison-toggle">
     <input type="checkbox" checked={compare} onChange={toggleComparison}/>
     <span>Показывать сравнение с предыдущим периодом</span>
    </label>
    {compare&&range&&<span className="digitization-comparison-period">Сравнение: {dateLabel(range.from)} — {dateLabel(range.to)}</span>}
   </div>}
   {compare&&finance&&!range&&<div className="digitization-comparison-status limited">Сравнение доступно для периодов до 31 дня.</div>}
   {compare&&range&&!previous&&!lock&&<div className="digitization-comparison-status" role="status">
    {financeResult.comparisonError?<><span>{financeResult.comparisonError}</span><button onClick={()=>setFinanceReload(v=>v+1)}>Повторить</button></>:'Загружаем предыдущий период…'}
   </div>}
   <div className="digitization-content wb-finance-content">
    <Finance key={accountId} data={finance} previous={previous} accountId={accountId} api={api} Table={Table} exportPeriod={period}/>
   </div>
  </DigitizationPage>;
 }
 if(section==='stocks')return <>
  {(error||data?.job?.error)&&<p className="notice" role="alert">{error||data.job.error}</p>}
  {lock&&<p className="notice" role="status">Обновляем остатки и историю заказов WB.</p>}
  <WbStocks stocks={data?.stocks} articles={data?.activity?.articles||{}}
   refresh={()=>sync('account',wbAccountPeriod(data?.activity,new Date(),analytics.requestedFrom),true)} busy={lock}/>
 </>;
 if(section==='forecast')return <WbSupplyPlan data={data}
  busy={lock} error={error||data?.job?.error} refresh={sync}/>;
 return <>
  <OverviewHeader/>
  {(error || data?.job?.error) && <p className="notice" role="alert">{error || data.job.error}</p>}
  {lock && <p className="notice" role="status">Обновляем данные WB…</p>}
  {section === 'overview' && <WbOverview key={accountId + (activity?.by_item?'items':'all')}
   activity={activity} stocks={data?.stocks} period={period} days={days}
   setDays={selectOverviewDays} busy={lock} Table={Table} Card={Card} SalesChart={SalesChart}/>}

 </>;
}
