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
import {WB_ACTIVITY_REFRESH_MS, wbActivityFresh, wbOverviewPeriod} from './wb-overview-period.mjs';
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
   <Card label="Доступно на складах WB" value={total(r=>r.model==='FBW','quantity')} note="Единиц · FBW" icon={Boxes} to="/wb/stocks"/>
   <Card label="Доступно на складах продавца" value={total(r=>r.model==='FBS','quantity')} note="Единиц · FBS" icon={Warehouse} to="/wb/stocks"/>
   <Card label="В пути к покупателям" value={total(()=>true,'to_client')} note="Единиц" icon={Truck} to="/wb/stocks"/>
   <Card label="Товары в отчёте об остатках" value={stocks ? new Set(stockRows.map(row=>row.nmId)).size : null} note="Артикулов WB" icon={Package} to="/wb/stocks"/>
  </div>
  <SalesChart data={{delivered_available:true,delivery_label:'Продано',by_sku:itemRows.map(row=>({...point(row),sku:row.nmId}))}}
   inv={{products}} period={days} setPeriod={setDays} chartWindow={chartWindow}
   externalRefresh showOrderRevenue={false} periodBusy={busy}
   sku={sku} setSku={setSku} selectedRange={selectedRange} setSelectedRange={setSelectedRange}/>
  <div className="mt-5"><MarketplaceHistory title="История заказов Wildberries" entries={history} Table={Table}
   resetKey={[range.from,range.to,sku].join(':')} totalLabel="Заказы" summaryOptions={wbHistorySummary}
   statusLabel={wbOrderStatusLabel} searchPlaceholder="Номер заказа"
   schemeLabel="Модель продаж" allSchemesLabel="FBW и FBS" schemes={[["FBW","Только FBW"],["FBS","Только FBS"],["unknown","Модель не указана"]]}
   warning={!Array.isArray(activity?.history_orders)?'Детали заказов появятся после обновления истории WB.':null}
   footnote="Статистика считает позиции заказов WB по SRID, включая отменённые. Период отбирается по дате создания заказа. Выкуп и возврат определяются по доступной статистике WB; подробные статусы доставки этот источник не сообщает."
   columns={[["scheme","Модель",v=>v==='unknown'?'—':v],["number","Заказ"],["event_date","Создан",wbOrderDate],["status","Статус",wbOrderStatusLabel],["warehouse_name","Склад",v=>v||'—'],["items","Состав"],["units","Единиц",number]]}/></div>
 </>;
}

const wbStockModes=[['all','Все склады'],['FBW','Склады WB'],['FBS','Склады продавца']];
const wbStockColumns=[
 ['quantity','Доступно, ед.'],['model','Модель',String],['chrtId','ID размера',String],
 ['to_client','К покупателю, ед.'],['from_client','От покупателя, ед.'],
];

function WbStocks({stocks, articles, refresh, busy}) {
 const [mode,setMode]=useState('all');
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
  emptyHelp={stocks?'Проверьте поиск и фильтры.':'Нажмите «Обновить остатки», чтобы загрузить данные WB.'}
  actions={<button type="button" className="primary" disabled={busy}
   onClick={refresh}>Обновить остатки <RefreshCw size={16}/></button>}/>;
}

export default function WbAnalytics({section, accountId, api, Table, Card, SalesChart}) {
 const url = '/wb/accounts/' + accountId + '/analytics';
 const [period, setPeriod] = useState(() => section === 'overview' ? wbOverviewPeriod(14) : initialPeriod(section));
 const [days, setDays] = useState(14);
 const [data, setData] = useState(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [finance,setFinance]=useState(null);
 const [financeReload,setFinanceReload]=useState(0);
 const financeAttempts=useRef(new Set());
 const running = Boolean(data?.job?.running);
 const overviewRefresh = useRef(null);
 const lastAutomaticAttempt = useRef(0);

 useEffect(() => {
  let active = true;
  let timer;
  async function load() {
   try {
    const next = await api(url);
    if (!active) return;
    setData(next);
    if (next.job.running) timer = setTimeout(load, 2500);
   } catch (e) {
    if (active) setError(e.message);
   }
  }
  load();
  return () => {active=false; clearTimeout(timer);};
 }, [url, busy]);

 async function sync(kind, dates=period, refreshIfStale=false) {
  if(section==='overview'&&kind==='activity'&&dates===period){
   dates=wbOverviewPeriod(days);
   setPeriod(dates);
  }
  setBusy(true);
  setError('');
  try {
   const body = kind === 'stocks' ? {section: kind} : {section: kind, date_from: dates.from, date_to: dates.to, refresh_if_stale:refreshIfStale};
   const result=await api(url + '/sync', body);
   if(result.error)setError(result.error);
   if(kind==='finance')setFinanceReload(value=>value+1);
  } catch (e) {
   setError(e.message);
  } finally {
   setBusy(false);
  }
 }

 useEffect(()=>{
  if(section!=='finance'||!period.from||!period.to||period.from>period.to)return;
  let live=true;
  setFinance(old=>old?.start===period.from&&old?.requested_end===period.to?old:null);
  const q=new URLSearchParams({date_from:period.from,date_to:period.to});
  const timer=setTimeout(()=>api('/wb/accounts/'+accountId+'/finance?'+q).then(next=>{
   if(!live)return;
   setFinance(next);
   const key=accountId+':'+period.from+':'+period.to;
   if(!busy&&!running&&next.cache.eligible_missing_days.length>0&&
      !(next.cache.retry_at>Date.now()/1000)&&!financeAttempts.current.has(key)){
    financeAttempts.current.add(key);
    sync('finance',period);
   }
  }).catch(e=>{if(live)setError(e.message)}),120);
  return()=>{live=false;clearTimeout(timer)};
 },[section,accountId,period.from,period.to,running,financeReload]);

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

 const activeData = data?.activity;
 const lock = busy || running;
 const validPeriod = period.from && period.to && period.from <= period.to;
 const activity = data?.activity;
 function selectOverviewDays(value) {
  const next = wbOverviewPeriod(value);
  setDays(value);
  setPeriod(next);
  if (!lock && (!activity || activity.start > next.from || activity.end < next.to)) sync('activity',next);
 }
 const buttons = {
  overview: [['activity','Обновить заказы и продажи'],['stocks','Обновить остатки']],
 };
 if(section==='finance'){
  const cache=finance?.cache;
  return <DigitizationPage period={<DigitizationPeriodCard status={finance&&
   <div className={"digitization-cache-status "+(cache.complete?"hit":"miss")}>{cache.complete?<CircleCheck size={15}/>:<Database size={15}/>}
    <span>Внутренняя БД: {cache.available_days} из {cache.requested_days} дн.</span>
    {finance.at&&<small>обновлено {new Date(finance.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})}</small>}
   </div>}>
   <DigitizationPeriodPicker period={period} onChange={setPeriod} initialPreset="month"
    loadMissingDays={loadCalendarMissing} coverageVersion={String(running)+":"+financeReload}/>
    <button className="primary digitization-refresh" type="button" disabled={lock||!validPeriod||cache?.retry_at>Date.now()/1000}
     onClick={()=>sync('finance')}>Загрузить недостающие дни <RefreshCw size={16}/></button>
  </DigitizationPeriodCard>}>
   <p className="muted mb-3">Сохранённые дни читаются из базы. Новые отчёты загружаются ежедневно в 08:00 по Москве; текущий день доступен в «Обзоре».</p>
   {(error || cache?.error || data?.job?.error) && <p className="notice" role="alert">{error || cache?.error || data.job.error}</p>}
   {cache?.retry_at>Date.now()/1000&&<p className="muted mb-3">Повторная загрузка доступна после {new Date(cache.retry_at*1000).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} (МСК). Сохранённые данные доступны.</p>}
   {lock && <p className="notice" role="status">Загружаем недостающие отчёты WB. Сохранённые дни не запрашиваются повторно.</p>}
   {cache?.pending_days?.length>0&&<p className="notice">Нет полного отчёта WB за {cache.pending_days.length} дн. Опубликованные дни сохранены; ожидающие отчёты за последние 14 дней проверяются утром.</p>}
   <div className="digitization-content">
    <Finance key={accountId} data={finance} accountId={accountId} api={api} Table={Table}/>
   </div>
  </DigitizationPage>;
 }
 if(section==='stocks')return <>
  {(error||data?.job?.error)&&<p className="notice" role="alert">{error||data.job.error}</p>}
  {lock&&<p className="notice" role="status">Загружаем остатки WB.</p>}
  <WbStocks stocks={data?.stocks} articles={data?.activity?.articles||{}}
   refresh={()=>sync('stocks')} busy={lock}/>
 </>;
 if(section==='forecast')return <WbSupplyPlan data={data} period={period} setPeriod={setPeriod}
  busy={lock} error={error||data?.job?.error} refresh={sync}/>;
 return <>
  <OverviewHeader marketplace="Wildberries" period={activeData&&{from:activeData.start,to:activeData.end}}
   updatedAt={activeData?.at} note="Сегодня входит в период · автообновление каждые 10 минут"
   actions={buttons[section].map(([kind,label])=><button key={kind} className="primary" type="button"
    disabled={lock || (kind!=='stocks' && !validPeriod)} onClick={()=>sync(kind)}>{label} <RefreshCw size={16}/></button>)}/>
  {(error || data?.job?.error) && <p className="notice" role="alert">{error || data.job.error}</p>}
  {lock && <p className="notice" role="status">Обновляем заказы и продажи WB…</p>}
  {section === 'overview' && <WbOverview key={accountId + (activity?.by_item?'items':'all')}
   activity={activity} stocks={data?.stocks} period={period} days={days}
   setDays={selectOverviewDays} busy={lock} Table={Table} Card={Card} SalesChart={SalesChart}/>}

 </>;
}
