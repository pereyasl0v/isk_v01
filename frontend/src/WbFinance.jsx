import {useEffect,useState} from 'react';
import {Boxes,Calculator,ReceiptText,Truck} from 'lucide-react';
import {DigitizationLayout,DigitizationSection,Metric} from './DigitizationLayout';
import {useWbFinanceInputs} from './wb-finance-inputs';

const format=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
const number=value=>value==null?'—':format.format(value);
const money=value=>value==null?'—':number(value)+' ₽';
const costKey=row=>[row.nmId,row.size,row.barcode].join('|');
const dateLabel=value=>value?.split('-').reverse().join('.');

export default function WbFinance({data:snapshot,accountId,api,Table}){
 const inputs=useWbFinanceInputs(accountId,api);
 const {costs,expenses:expenseMap,tax_rate:taxRate}=inputs.values;
 const [day,setDay]=useState('');
 const [expenseDay,setExpenseDay]=useState('');
 useEffect(()=>{setDay('');setExpenseDay('')},[snapshot?.start,snapshot?.end]);
 if(!snapshot)return <p className="notice">Читаем ежедневные отчёты из внутренней базы…</p>;
 const dates=[];
 for(let t=Date.parse(snapshot.start);t<=Date.parse(snapshot.end);t+=86400000)dates.push(new Date(t).toISOString().slice(0,10));
 const selected=day?snapshot.days?.[day]:snapshot;
 const reports=selected?.reports||[];
 const items=selected?.items||[];
 const totals=selected?.totals||{};
 const expenseDates=day?[day]:dates;
 const expenses=expenseDates.reduce((sum,date)=>sum+Number(expenseMap[date]||0),0);
 const complete=reports.length>0&&reports.every(report=>report.detail);
 const covered=inputs.loaded&&complete&&items.every(row=>costs[costKey(row)]!=null);
 const cogs=covered?items.reduce((sum,row)=>sum+row.quantity*costs[costKey(row)],0):null;
 const realized=totals.sales;
 const tax=inputs.loaded&&Number.isFinite(realized)?Math.round(Math.max(0,realized)*taxRate)/100:null;
 const profit=covered&&tax!=null?Math.round((totals.payable-cogs-tax-expenses)*100)/100:null;
 const reportedDays=new Set(reports.map(row=>row.start));
 const periodComplete=reportedDays.size===expenseDates.length;
 const metrics=[
  {label:periodComplete?'Чистая прибыль / Маржинальность':'Чистая прибыль (предварительно)',value:profit,
   note:realized&&profit!=null?number(profit/realized*100)+'%':undefined,icon:Boxes},
  {label:'Реализация',value:realized,note:complete?number(items.reduce((sum,row)=>sum+row.quantity,0))+' шт.':undefined},
  {label:'К перечислению за товар',value:totals.for_pay},
  {label:'К оплате по отчётам WB',value:totals.payable},
  {label:'Логистика',value:totals.delivery,icon:Truck},
  {label:'Хранение',value:totals.storage,icon:Boxes},
  {label:'Обработка товара',value:totals.processing},
  {label:'Себестоимость продаж',value:cogs,icon:Calculator},
  {label:'Операционные расходы',value:inputs.loaded?expenses:null},
  {label:'Расчётный налог УСН',value:tax,note:tax==null?undefined:`${number(taxRate)}% от ${money(Math.max(0,realized))}`,icon:ReceiptText},
 ];
 function field(kind,key,label,{min=0,max=1e9}={}){
  const id=kind+':'+key;
  return <input type="number" min={min} max={max} step="0.01" aria-label={label}
   disabled={!inputs.loaded||inputs.pending[id]} value={inputs.get(kind,key)}
   onChange={event=>inputs.edit(kind,key,event.target.value)}
   onBlur={event=>inputs.save(kind,key,event.target.validity.badInput)}
   onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();inputs.save(kind,key,event.currentTarget.validity.badInput)}}}/>;
 }
 const editingDay=expenseDay||day||dates.at(-1)||'';
 const history=expenseDates.map(date=>{
  const row=snapshot.days?.[date];
  const data=row?.totals;
  return {date,published:Boolean(row?.reports?.length),delivery:data?.delivery,storage:data?.storage,
   processing:data?.processing,other:data?Math.round((data.for_pay-data.payable-data.delivery-data.storage-data.processing)*100)/100:null,own:inputs.loaded?Number(expenseMap[date]||0):null};
 });
 return <DigitizationLayout header={<>
  <label className="field digitization-day-filter">Показать прибыль<select value={day} onChange={event=>setDay(event.target.value)}>
   <option value="">За весь период</option>
   {dates.map(date=><option key={date} value={date}>{dateLabel(date)}{snapshot.days?.[date]?.reports?.length?'':' · нет отчёта'}</option>)}
  </select></label>
  {inputs.error&&<p className="notice" role="alert">{inputs.error} {!inputs.loaded&&<button type="button" onClick={inputs.retry}>Повторить</button>}</p>}
  {!inputs.loaded&&!inputs.error&&<p className="muted" role="status">Читаем себестоимость и расходы из базы…</p>}
  {Object.keys(inputs.pending).length>0&&<p className="muted" role="status">Сохраняем в базе…</p>}
  {!reports.length?<p className="notice">WB пока не опубликовал ежедневные отчёты за выбранные даты. Это не означает, что продаж или расходов не было.</p>
   :!periodComplete&&<p className="notice">Отчёты опубликованы за {reportedDays.size} из {expenseDates.length} дн. Прибыль предварительная.</p>}
  {complete&&!covered&&inputs.loaded&&<p className="notice">Для расчёта чистой прибыли укажите себестоимость проданных или возвращённых товаров.</p>}
  {reports.length>0&&!complete&&<p className="notice">По части отчётов ещё нет полной детализации WB.</p>}
 </>} metrics={reports.length>0&&metrics.map(metric=><Metric key={metric.label} {...metric}/>)}
 products={items.length>0&&<DigitizationSection title="Продажи и себестоимость по артикулам">
  <p className="muted mb-3">Себестоимость хранится в базе кабинета и доступна на всех устройствах. Сохранение — при выходе из поля или по Enter.</p>
  <Table rows={items} tableClassName="digitization-sales-table wb-cost-table" label="Продажи и себестоимость по артикулам" columns={[
   ['nmId','Артикул WB'],['article','Артикул продавца'],['size','Размер'],['barcode','Баркод'],
   ['quantity','Продано за вычетом возвратов, шт',number],
   ['cost','Себестоимость единицы, ₽',(_,row)=>field('costs',costKey(row),`Себестоимость ${row.article||row.nmId}, ${row.barcode||row.size}`)],
  ]}/>
 </DigitizationSection>}
 expenses={<DigitizationSection title="Налоги и операционные расходы">
  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
   <label className="field">УСН «Доходы», %{field('tax_rate','rate','УСН «Доходы», %',{max:100})}</label>
   <label className="field">Дата расхода<select value={editingDay} onChange={event=>setExpenseDay(event.target.value)}>
    {dates.map(date=><option value={date} key={date}>{dateLabel(date)}</option>)}
   </select></label>
   {editingDay&&<label className="field">Расходы вне WB за день, ₽{field('expenses',editingDay,'Расходы вне WB за день, ₽',{min:-1e9})}</label>}
  </div>
  <p className="muted mt-2">Расходы вне WB за выбранный период: {inputs.loaded?money(expenses):'—'}. Суммы сохраняются по датам и кабинетам.</p>
  <p className="muted mt-2">Оценка УСН по реализации WB до удержаний, без учёта страховых взносов.</p>
 </DigitizationSection>}
 operations={<>
  <DigitizationSection title="История расходов по дням">
   <Table rows={history} label="История расходов по дням" columns={[
    ['date','Дата',dateLabel],['published','Отчёт WB',v=>v?'Опубликован':'Нет отчёта'],
    ['delivery','Логистика',money],['storage','Хранение',money],['processing','Обработка',money],['other','Прочие удержания / корректировки',money],['own','Расходы вне WB',money],
   ]}/>
  </DigitizationSection>
  <DigitizationSection title="Ежедневные отчёты WB" last>
   <Table rows={reports} label="Отчёты реализации WB" columns={[
    ['id','Номер'],['start','Начало',dateLabel],['end','Окончание',dateLabel],
    ['type','Тип',v=>({1:'Основной',2:'По выкупам'}[v]||(v??''))],
    ['for_pay','За товар',money],['delivery','Доставка',money],['storage','Хранение',money],['processing','Обработка',money],['payable','К оплате',money],
   ]}/>
  </DigitizationSection>
 </>}/>;
}
