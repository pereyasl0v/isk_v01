import {useEffect, useState} from 'react';
import {RefreshCw} from 'lucide-react';

const format = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
const number = value => value == null ? '—' : format.format(value);
const money = value => value == null ? '—' : number(value) + ' ₽';
const sections = {overview: 'Обзор', finance: 'Оцифровка', stocks: 'Остатки', forecast: 'Прогноз пополнения'};
const dateFormat = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Moscow'});

function initialPeriod(section) {
 const today = new Date();
 if (section === 'finance') {
  const [year, month] = dateFormat.format(today).split('-').map(Number);
  const end = new Date(Date.UTC(year, month - 1, 0, 12));
  return {from: dateFormat.format(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1, 12))),
          to: dateFormat.format(end)};
 }
 return {from: dateFormat.format(new Date(today.getTime() - 14 * 86400000)),
         to: dateFormat.format(new Date(today.getTime() - 86400000))};
}

const productColumns = [['nmId', 'Артикул WB'], ['article', 'Артикул продавца'], ['size', 'Размер']];
const costKey = row => [row.nmId, row.size, row.barcode].join('|');

function Finance({data, accountId, Table, Card}) {
 const storageKey = 'isk:wb:costs:' + accountId;
 const [costs, setCosts] = useState(() => {
  try { return JSON.parse(localStorage.getItem(storageKey)) || {}; }
  catch { return {}; }
 });
 const [tax, setTax] = useState('');
 const [expenses, setExpenses] = useState('');
 if (!data) return <p className="notice">Загрузите еженедельные отчёты WB за выбранный период.</p>;
 const {totals, reports, items} = data;
 if (!reports.length) return <p className="notice">За выбранный период WB не вернул закрытых еженедельных отчётов.</p>;
 const reportDays = new Set();
 for (const report of reports) {
  const end = Date.parse(report.end);
  for (let day = Date.parse(report.start); day <= end; day += 86400000) {
   reportDays.add(new Date(day).toISOString().slice(0,10));
  }
 }
 const periodComplete = reportDays.size === (Date.parse(data.end) - Date.parse(data.start)) / 86400000 + 1;
 const complete = reports.every(report => report.detail);
 const covered = complete && items.every(row => costs[costKey(row)] !== undefined && costs[costKey(row)] !== '');
 const cogs = covered ? items.reduce((sum, row) => sum + row.quantity * Number(costs[costKey(row)]), 0) : null;
 const profit = covered && periodComplete && tax !== '' && expenses !== '' ? totals.payable - cogs - Number(tax) - Number(expenses) : null;
 return <>
  <div className="metrics">
   <Card label="Продажи, ₽" value={totals.sales}/>
   <Card label="К оплате по отчётам WB, ₽" value={totals.payable}/>
   <Card label="Себестоимость, ₽" value={cogs}/>
   <Card label="Прибыль после налога, ₽" value={profit}/>
  </div>
  {!periodComplete && <p className="notice" role="status">Отчёты WB покрывают {reportDays.size} дн. периода. Закрытая прибыль за весь период появится после загрузки остальных отчётов.</p>}
  {!complete && <p className="notice" role="status">Для части отчётов WB не вернул строки детализации. Доступны итоговые суммы WB.</p>}
  <section className="panel">
   <h2>Еженедельные отчёты</h2>
   <Table rows={reports} columns={[
    ['id','Номер'],['start','Начало'],['end','Окончание'],
    ['type','Тип',v=>({1:'Основной',2:'По выкупам'}[v] || String(v ?? '—'))],
    ['for_pay','За товар',money],['delivery','Доставка',money],['storage','Хранение',money],
    ['processing','Обработка',money],['payable','К оплате',money],
   ]}/>
  </section>
  <section className="panel">
   <h2>Себестоимость и расходы</h2>
   <div className="flex flex-wrap gap-2">
    <label className="field">Налог за период, ₽<input type="number" step="0.01" value={tax} onChange={e=>setTax(e.target.value)}/></label>
    <label className="field">Расходы вне WB за период, ₽<input type="number" step="0.01" value={expenses} onChange={e=>setExpenses(e.target.value)}/></label>
   </div>
   <Table rows={items} columns={[
    ...productColumns,['barcode','Баркод'],['quantity','Продано за вычетом возвратов, шт',number],
    ['cost','Себестоимость единицы, ₽',(_, row)=><input type="number" min="0" step="0.01"
     aria-label={`Себестоимость ${row.article || row.nmId}, ${row.barcode || row.size}`}
     value={costs[costKey(row)] ?? ''} onChange={event=>{
      const value=event.target.value;
      if(value!=='' && (!Number.isFinite(Number(value)) || Number(value)<0))return;
      const next={...costs,[costKey(row)]:value};
      setCosts(next);
      try { localStorage.setItem(storageKey,JSON.stringify(next)); } catch {}
     }}/ >],
   ]}/>
  </section>
 </>;
}

export default function WbAnalytics({section, accountId, api, Table, Card}) {
 const url = '/wb/accounts/' + accountId + '/analytics';
 const [period, setPeriod] = useState(() => initialPeriod(section));
 const [data, setData] = useState(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [lead, setLead] = useState(14);
 const running = Boolean(data?.job?.running);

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

 async function sync(kind) {
  setBusy(true);
  setError('');
  try {
   const body = kind === 'stocks' ? {section: kind} : {section: kind, date_from: period.from, date_to: period.to};
   await api(url + '/sync', body);
  } catch (e) {
   setError(e.message);
  } finally {
   setBusy(false);
  }
 }

 const activeData = data?.[section === 'overview' || section === 'forecast' ? 'activity' : section];
 const lock = busy || running;
 const validPeriod = period.from && period.to && period.from <= period.to;
 const activity = data?.activity;
 const activityTotals = activity?.days.reduce((totals, day) => ({
  orders: totals.orders + day.orders, sales: totals.sales + day.sales, returns: totals.returns + day.returns,
 }), {orders:0,sales:0,returns:0});
 const buttons = {
  overview: [['activity','Обновить заказы и продажи']],
  finance: [['finance','Загрузить отчёты WB']],
  stocks: [['stocks','Обновить остатки']],
  forecast: [['activity','Обновить заказы'],['stocks','Обновить остатки']],
 };
 return <>
  <header className="overview-heading">
   <div><h1>{sections[section]}</h1>
    <p className="muted">{activeData?.start && `Данные за ${activeData.start} — ${activeData.end}`}
     {activeData?.at && ` · обновлено ${new Date(activeData.at).toLocaleString('ru-RU')}`}</p>
   </div>
   <div className="flex flex-wrap gap-2 items-center">
    {section !== 'stocks' && <>
     <input type="date" aria-label="Начало периода" value={period.from} onChange={e=>setPeriod({...period,from:e.target.value})}/>
     <input type="date" aria-label="Конец периода" value={period.to} onChange={e=>setPeriod({...period,to:e.target.value})}/>
    </>}
    {buttons[section].map(([kind,label])=><button key={kind} className="primary" type="button"
     disabled={lock || (kind!=='stocks' && !validPeriod)} onClick={()=>sync(kind)}>{label} <RefreshCw size={16}/></button>)}
   </div>
  </header>
  {(error || data?.job?.error) && <p className="notice" role="alert">{error || data.job.error}</p>}
  {lock && <p className="notice" role="status">Загружаем данные WB. Финансовая выгрузка может занять несколько минут.</p>}
  {section === 'finance' && <Finance key={data?.finance?.start + ':' + data?.finance?.end} data={data?.finance} accountId={accountId} Table={Table} Card={Card}/>}
  {section === 'overview' && activityTotals && <div className="metrics">
   <Card label="Заказы без отмен" value={activityTotals.orders}/>
   <Card label="Продажи" value={activityTotals.sales}/>
   <Card label="Возвраты" value={activityTotals.returns}/>
  </div>}
  {section === 'overview' && <section className="panel">
   <h2>Оперативные данные по дням</h2>
   <Table rows={activity?.days || []} columns={[
    ['date','Дата'],['orders','Заказы без отмен',number],['sales','Продажи',number],['returns','Возвраты',number],
   ]}/>
  </section>}
  {section === 'stocks' && <section className="panel">
   <h2>Остатки по складам</h2>
   <Table rows={data?.stocks?.rows || []} columns={[
    ['nmId','Артикул WB'],['chrtId','ID размера'],['model','Модель'],['warehouse','Склад'],
    ['quantity','Доступно',number],['to_client','К покупателю',number],['from_client','От покупателя',number],
   ]}/>
  </section>}
  {section === 'forecast' && <section className="panel">
   <h2>Запас по артикулам и модели продаж</h2>
   <p className="muted">{activity
    ? `Темп заказов без отмен за ${activity.start} — ${activity.end}. Остатки суммируются по складам каждой модели. Темп рассчитан по календарным дням.`
    : 'Загрузите заказы и актуальные остатки для расчёта.'}</p>
   {data?.stocks?.at && <p className="muted">Остатки на {new Date(data.stocks.at).toLocaleString('ru-RU')}.</p>}
   <label className="field">Срок пополнения, дней<input type="number" min="0" step="1" value={lead} onChange={e=>setLead(e.target.value)}/></label>
   <Table rows={data?.forecast || []} columns={[
    ['nmId','Артикул WB'],['model','Модель'],['stock','Остаток',number],['orders','Заказы за период',number],
    ['days_left','Дней запаса',number],
    ['decision','Пополнение',(_,r)=>r.days_left==null?'—':r.days_left<=Number(lead)?'Проверить поставку':'Запаса хватает'],
   ]}/>
  </section>}
 </>;
}
