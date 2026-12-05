import DateRangeFields from './DateRangeFields';
import WbSupplyPlan from './WbSupplyPlan';
import StockInventoryLayout from './StockInventoryLayout';
import {DigitizationLayout, DigitizationPage, DigitizationPeriodCard, DigitizationSection, Metric} from './DigitizationLayout';
import {useEffect, useRef, useState} from 'react';
import {Boxes, Calculator, CircleCheck, Package, ReceiptText, RefreshCw, Truck, Warehouse} from 'lucide-react';
import {WB_ACTIVITY_REFRESH_MS, wbActivityFresh, wbOverviewPeriod} from './wb-overview-period.mjs';
import {salesSelectionWindow} from './sales-chart-range.mjs';

const format = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
const number = value => value == null ? '—' : format.format(value);
const money = value => value == null ? '—' : number(value) + ' ₽';
const dateFormat = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Moscow'});

function initialPeriod(section) {
 const today = new Date();
 if (section === 'finance') {
  const to = dateFormat.format(today);
  return {from: to.slice(0, 7) + '-01', to};
 }
 return {from: dateFormat.format(new Date(today.getTime() - 14 * 86400000)),
         to: dateFormat.format(new Date(today.getTime() - 86400000))};
}

const productColumns = [['nmId', 'Артикул WB'], ['article', 'Артикул продавца'], ['size', 'Размер']];
const costKey = row => [row.nmId, row.size, row.barcode].join('|');

function Finance({data: snapshot, accountId, Table}) {
 const storageKey = 'isk:wb:costs:' + accountId;
 const [costs, setCosts] = useState(() => {
  try { return JSON.parse(localStorage.getItem(storageKey)) || {}; }
  catch { return {}; }
 });
 const rateKey = 'isk:wb:usn-rate:' + accountId;
 const [taxRate, setTaxRate] = useState(() => {
  try { return localStorage.getItem(rateKey) ?? '6'; }
  catch { return '6'; }
 });
 function saveTaxRate(event) {
  const value = event.target.value;
  setTaxRate(value);
  if(value==='' || !event.target.validity.valid)return;
  try { localStorage.setItem(rateKey,value); } catch {}
 }
 const [day, setDay] = useState('');
 const expenseKey = 'isk:wb:daily-expenses:' + accountId;
 const [expenseMap, setExpenseMap] = useState(() => {
  try { return JSON.parse(localStorage.getItem(expenseKey)) || {}; } catch { return {}; }
 });
 function setExpense(date, value) {
  const next = {...expenseMap, [date]: value};
  setExpenseMap(next);
  try { localStorage.setItem(expenseKey, JSON.stringify(next)); } catch {}
 }
 const [legacyExpenses, setLegacyExpenses] = useState('0');
 if (!snapshot) return <p className="notice">Загрузите ежедневные отчёты WB за выбранный период.</p>;
 const dates = [];
 for (let t = Date.parse(snapshot.start); t <= Date.parse(snapshot.end); t += 86400000)
  dates.push(new Date(t).toISOString().slice(0,10));
 const picker = snapshot.days && <label className="field digitization-day-filter">Показать прибыль
  <select value={day} onChange={event=>setDay(event.target.value)}>
   <option value="">За весь период</option>
   {dates.map(date=><option key={date} value={date}>{date}{snapshot.days[date] ? '' : ' · нет отчёта'}</option>)}
  </select></label>;
 const data = day ? snapshot.days?.[day] && {...snapshot.days[day], start:day, end:day} : snapshot;
 if (!data?.reports.length) return <>{picker}<p className="notice">За выбранные даты в выгрузке WB пока нет отчётов. Прибыль ещё неизвестна.</p></>;
 const {totals, reports, items} = data;
 const expenseDates = day ? [day] : dates;
 const expenses = snapshot.days ? expenseDates.reduce((sum,date)=>sum + Number(expenseMap[date] || 0),0) : Number(legacyExpenses);
 const reportDays = new Set();
 for (const report of reports) {
  const end = Date.parse(report.end);
  for (let day = Date.parse(report.start); day <= end; day += 86400000) {
   reportDays.add(new Date(day).toISOString().slice(0,10));
  }
 }
 const requestedDays = (Date.parse(data.end) - Date.parse(data.start)) / 86400000 + 1;
 const periodComplete = reportDays.size === requestedDays;
 const complete = reports.every(report => report.detail);
 const covered = complete && items.every(row => costs[costKey(row)] !== undefined && costs[costKey(row)] !== '');
 const cogs = covered ? items.reduce((sum, row) => sum + row.quantity * Number(costs[costKey(row)]), 0) : null;
 const realized = totals.sales;
 const rate = Number(taxRate);
 const taxBase = Number.isFinite(realized) ? Math.max(0,realized) : null;
 const tax = taxBase !== null && taxRate !== '' && Number.isFinite(rate) && rate >= 0 && rate <= 100
  ? Math.round(taxBase * rate) / 100 : null;
 const profit = covered && tax !== null
  ? Math.round((totals.payable - cogs - tax - Number(expenses)) * 100) / 100 : null;
 const margin = profit != null && realized ? number(profit / realized * 100) + '%' : undefined;
 const quantity = complete ? items.reduce((sum,row)=>sum+row.quantity,0) : null;
 const metrics = [
  {label:periodComplete && !snapshot.days ? 'Чистая прибыль/Марж-сть' : 'Чистая прибыль (предварительно)',
   value:profit, note:periodComplete?margin:[`Отчёты за ${reportDays.size} из ${requestedDays} дн.`, margin].filter(Boolean).join(' · '),
   icon:Boxes},
  {label:'Реализация', value:realized, note:quantity == null ? undefined : number(quantity)+' шт.'},
  {label:'К перечислению за товар', value:totals.for_pay},
  {label:'К оплате по отчётам WB', value:totals.payable},
  {label:'Логистика', value:totals.delivery, icon:Truck},
  {label:'Хранение', value:totals.storage, icon:Boxes},
  {label:'Обработка товара', value:totals.processing},
  {label:'Себестоимость продаж', value:cogs, icon:Calculator},
  {label:'Операционные расходы', value:expenses},
  {label:'Расчётный налог УСН', value:tax, note:tax==null?undefined:`${number(rate)}% от ${money(taxBase)}`, icon:ReceiptText},
 ].filter(metric=>Number.isFinite(metric.value));
 return <DigitizationLayout
  header={<>
   {picker}
   {!snapshot.days && <p className="notice">Сохранён недельный отчёт. Чтобы выбрать день, нажмите «Обновить период».</p>}
   {!periodComplete && <p className="notice" role="status">Отчёты WB покрывают {reportDays.size} из {requestedDays} дн. периода. Предварительная прибыль учитывает реализацию по загруженным отчётам и введённые расходы целиком.</p>}
   {complete && !covered && <p className="notice">Для расчёта чистой прибыли укажите себестоимость проданных или возвращённых товаров ниже.</p>}
   {!complete && <p className="notice" role="status">По части отчётов доступны только итоговые суммы WB.</p>}
  </>}
  metrics={metrics.length>0&&metrics.map(metric=><Metric key={metric.label} {...metric}/>)}
  products={items.length>0&&<DigitizationSection title="Продажи и себестоимость по артикулам">
   <Table rows={items} tableClassName="digitization-sales-table wb-cost-table" label="Продажи и себестоимость по артикулам" columns={[
    ...productColumns,['barcode','Баркод'],['quantity','Продано за вычетом возвратов, шт',number],
    ['cost','Себестоимость единицы, ₽',(_, row)=><input type="number" min="0" step="0.01"
     aria-label={`Себестоимость ${row.article || row.nmId}, ${row.barcode || row.size}`}
     value={costs[costKey(row)] ?? ''} onChange={event=>{
      const value=event.target.value;
      if(value!=='' && (!Number.isFinite(Number(value)) || Number(value)<0))return;
      const next={...costs,[costKey(row)]:value};
      setCosts(next);
      try { localStorage.setItem(storageKey,JSON.stringify(next)); } catch {}
     }}/>],
   ]}/>
  </DigitizationSection>}
  expenses={<DigitizationSection title="Налоги и операционные расходы">
   <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
    <label className="field">УСН «Доходы», %<input type="number" min="0" max="100" step="0.01" value={taxRate} onChange={saveTaxRate}/></label>
    {snapshot.days && expenseDates.length > 1
     ? <div>Расходы вне WB за период: {money(expenses)}<p className="muted">Чтобы внести расходы, выберите день.</p></div>
     : <label className="field">Расходы вне WB, ₽<input type="number" step="0.01"
       value={snapshot.days ? expenseMap[expenseDates[0]] ?? '0' : legacyExpenses}
       onChange={e=>snapshot.days ? setExpense(expenseDates[0], e.target.value) : setLegacyExpenses(e.target.value)}/></label>}
   </div>
   {tax!=null&&<p className="muted mt-2">Оценка УСН по реализации WB до удержаний, без учёта страховых взносов.</p>}
  </DigitizationSection>}
  operations={<DigitizationSection title={snapshot.days ? "Ежедневные отчёты WB" : "Еженедельные отчёты WB"} last>
   <Table rows={reports} label="Отчёты реализации WB" columns={[
    ['id','Номер'],['start','Начало'],['end','Окончание'],
    ['type','Тип',v=>({1:'Основной',2:'По выкупам'}[v] || (v ?? ''))],
    ['for_pay','За товар',v=>v==null?'':money(v)],['delivery','Доставка',v=>v==null?'':money(v)],
    ['storage','Хранение',v=>v==null?'':money(v)],['processing','Обработка',v=>v==null?'':money(v)],
    ['payable','К оплате',v=>v==null?'':money(v)],
   ].filter(([key])=>reports.some(report=>report[key]!=null))}/>
  </DigitizationSection>}
 />;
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
 const selected = new Map(itemRows.filter(row=>row.nmId===sku).map(row=>[row.date,row]));
 const history = visible.filter(row=>row.date>=range.from&&row.date<=range.to)
  .map(row=>sku==='all'?row:selected.get(row.date)||{date:row.date,orders:0,sales:0,returns:0});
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
  <section className="panel mt-5">
   <div className="panel-title"><h3>Заказы, продажи и возвраты по дням</h3></div>
   <Table rows={history} columns={[
    ['date','Дата'],['orders','Заказы без отмен',number],['sales','Продажи',number],['returns','Возвраты',number],
   ]}/>
  </section>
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
   await api(url + '/sync', body);
  } catch (e) {
   setError(e.message);
  } finally {
   setBusy(false);
  }
 }

 overviewRefresh.current = () => {
  if(document.hidden||busy||running)return;
  const now=new Date();
  const dates=wbOverviewPeriod(days,now);
  setPeriod(previous=>previous.from===dates.from&&previous.to===dates.to?previous:dates);
  if(wbActivityFresh(data?.activity,dates,now)||now.getTime()-lastAutomaticAttempt.current<WB_ACTIVITY_REFRESH_MS)return;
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
  const delay=wbActivityFresh(data.activity,dates)?Math.max(0,WB_ACTIVITY_REFRESH_MS-age):0;
  timer=setTimeout(check,delay);
  const visible=()=>{if(!document.hidden)overviewRefresh.current();};
  document.addEventListener('visibilitychange',visible);
  return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',visible);};
 },[section,Boolean(data),data?.activity?.at,running,days]);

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
  const finance=data?.finance;
  return <DigitizationPage period={<DigitizationPeriodCard status={finance&&
   <div className="digitization-cache-status hit"><CircleCheck size={15}/>
    <span>Данные за {finance.start} — {finance.end}</span>
    {finance.at&&<small>обновлено {new Date(finance.at).toLocaleString('ru-RU')}</small>}
   </div>}>
   <div className="date-range-actions">
    <DateRangeFields period={period} setPeriod={setPeriod} fromLabel="Начало периода" toLabel="Конец периода"/>
    <button className="primary digitization-refresh" type="button" disabled={lock||!validPeriod}
     onClick={()=>sync('finance')}>Обновить период <RefreshCw size={16}/></button>
   </div>
  </DigitizationPeriodCard>}>
   {(error || data?.job?.error) && <p className="notice" role="alert">{error || data.job.error}</p>}
   {lock && <p className="notice" role="status">Загружаем отчёты WB за выбранный период.</p>}
   <div className="digitization-content">
    <Finance key={finance?.start + ':' + finance?.end} data={finance} accountId={accountId} Table={Table}/>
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
  <div className="overview-heading marketplace-overview-heading">
   <div><h1>Обзор кабинета</h1>
    {section==='overview'&&<p className="muted mt-2">Продажи и остатки Wildberries</p>}
    <p className="muted wb-activity-updated">{activeData?.start && `Данные за ${activeData.start} — ${activeData.end}`}
     {activeData?.at && ` · обновлено ${new Date(activeData.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})}`}</p>
    <p className="muted wb-activity-updated">Сегодня входит в период · автообновление каждые 10 минут</p>
   </div>
   <div className="marketplace-actions">
    {buttons[section].map(([kind,label])=><button key={kind} className="primary" type="button"
     disabled={lock || (kind!=='stocks' && !validPeriod)} onClick={()=>sync(kind)}>{label} <RefreshCw size={16}/></button>)}
   </div>
  </div>
  {(error || data?.job?.error) && <p className="notice" role="alert">{error || data.job.error}</p>}
  {lock && <p className="notice" role="status">Обновляем заказы и продажи WB…</p>}
  {section === 'overview' && <WbOverview key={accountId + (activity?.by_item?'items':'all')}
   activity={activity} stocks={data?.stocks} period={period} days={days}
   setDays={selectOverviewDays} busy={lock} Table={Table} Card={Card} SalesChart={SalesChart}/>}

 </>;
}
