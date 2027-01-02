import {useFifoMode} from './FifoMode';
import {costKey,wbPeriodMetrics} from './wb-finance-metrics.mjs';
import {compareMetric} from './digitization-comparison.mjs';
import DigitizationOperations from './DigitizationOperations';
import {wbFinanceOperations} from './wb-finance-operations.mjs';
import {Boxes,Calculator,ReceiptText,Truck} from 'lucide-react';
import {DigitizationLayout,DigitizationSection,Metric} from './DigitizationLayout';
import {useWbFinanceInputs} from './wb-finance-inputs';

const format=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
const number=value=>value==null?'—':format.format(value);
const money=value=>value==null?'—':number(value)+' ₽';

export default function WbFinance({data:snapshot,previous,accountId,api,Table}){
 const fifo=useFifoMode(accountId,'wb',snapshot,previous);
 const inputs=useWbFinanceInputs(accountId,api);
 const {tax_rate:taxRate}=inputs.values;
 if(!snapshot)return <p className="notice">Читаем ежедневные отчёты из внутренней базы…</p>;
 const {dayCount,reports,items,complete,covered,reportedDays,periodComplete,values}=wbPeriodMetrics(snapshot,inputs,fifo.cogs);
 const prior=wbPeriodMetrics(previous,inputs,fifo.previousCogs);
 const {sales:realized,profit,tax}=values;
 function metric(key,label,extra={}){
  return {label,value:values[key],...extra,
   comparison:periodComplete&&prior?.periodComplete?compareMetric(values[key],prior.values[key]):null};
 }
 const grouped=new Map();
 if(fifo.enabled)for(const item of items){
  const key=String(item.nmId),prev=grouped.get(key);
  grouped.set(key,prev?{...prev,size:'—',barcode:'—',quantity:prev.quantity+item.quantity}:item);
 }
 const metrics=[
  metric('profit',periodComplete?'Чистая прибыль / Маржинальность':'Чистая прибыль (предварительно)',
   {note:realized&&profit!=null?number(profit/realized*100)+'%':undefined,icon:Boxes}),
  metric('sales','Реализация',{note:complete?number(items.reduce((sum,row)=>sum+row.quantity,0))+' шт.':undefined}),
  metric('for_pay','К перечислению за товар'),
  metric('payable','К оплате по отчётам WB'),
  metric('delivery','Логистика',{icon:Truck,direction:'lower'}),
  metric('storage','Хранение',{icon:Boxes,direction:'lower'}),
  metric('processing','Обработка товара',{direction:'lower'}),
  metric('cogs','Себестоимость продаж',{icon:Calculator,direction:'lower'}),
  metric('tax','Расчётный налог УСН',{note:tax==null?undefined:`${number(taxRate)}% от ${money(Math.max(0,realized))}`,icon:ReceiptText,direction:'lower'}),
 ];
 function field(kind,key,label,{min=0,max=1e9}={}){
  const id=kind+':'+key;
  return <input type="number" min={min} max={max} step="0.01" aria-label={label}
   disabled={!inputs.loaded||inputs.pending[id]} value={inputs.get(kind,key)}
   onChange={event=>inputs.edit(kind,key,event.target.value)}
   onBlur={event=>inputs.save(kind,key,event.target.validity.badInput)}
   onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();inputs.save(kind,key,event.currentTarget.validity.badInput)}}}/>;
 }
 return <DigitizationLayout header={<>
  {fifo.control}
  {inputs.error&&<p className="notice" role="alert">{inputs.error} {!inputs.loaded&&<button type="button" onClick={inputs.retry}>Повторить</button>}</p>}
  {!inputs.loaded&&!inputs.error&&<p className="muted" role="status">Читаем себестоимость и расходы из базы…</p>}
  {Object.keys(inputs.pending).length>0&&<p className="muted" role="status">Сохраняем в базе…</p>}
  {!reports.length?<p className="notice">WB пока не опубликовал ежедневные отчёты за выбранные даты. Это не означает, что продаж или расходов не было.</p>
   :!periodComplete&&<p className="notice">Отчёты опубликованы за {reportedDays.size} из {dayCount} дн. Прибыль предварительная.</p>}
  {prior&&!prior.periodComplete&&<p className="notice">Для сравнения есть отчёты за {prior.reportedDays.size} из {prior.dayCount} дн. предыдущего периода.</p>}
  {!fifo.enabled&&prior?.periodComplete&&inputs.loaded&&!prior.covered&&<p className="notice">Для сравнения прибыли и себестоимости не хватает {prior.complete?'себестоимости товаров':'детализации WB'} за предыдущий период.</p>}
  {!fifo.enabled&&complete&&!covered&&inputs.loaded&&<p className="notice">Для расчёта чистой прибыли укажите себестоимость проданных или возвращённых товаров.</p>}
  {reports.length>0&&!complete&&<p className="notice">По части отчётов ещё нет полной детализации WB.</p>}
 </>} metrics={reports.length>0&&metrics.map(metric=><Metric key={metric.label} {...metric}/>)}
 products={items.length>0&&<DigitizationSection title="Продажи и себестоимость по артикулам">
  <Table rows={fifo.enabled?[...grouped.values()]:items} tableClassName="digitization-sales-table wb-cost-table" label="Продажи и себестоимость по артикулам" columns={[
   ['nmId','Артикул WB'],['article','Артикул продавца'],['size','Размер'],['barcode','Баркод'],
   ['quantity','Продано за вычетом возвратов, шт',number],
   fifo.enabled?['fifo','FIFO за период, ₽',(_,row)=>money(fifo.current?.amounts?.get(String(row.nmId)))]:['cost','Себестоимость единицы, ₽',(_,row)=>field('costs',costKey(row),`Себестоимость ${row.article||row.nmId}, ${row.barcode||row.size}`)],
  ]}/>
 </DigitizationSection>}
 expenses={<DigitizationSection title="Налоги">
  <div className="max-w-xs">
   <label className="field">УСН «Доходы», %{field('tax_rate','rate','УСН «Доходы», %',{max:100})}</label>
  </div>
 </DigitizationSection>}
 operations={<DigitizationOperations title="Начисления WB по типам операций" rows={wbFinanceOperations(reports)} nameLabel="Тип операции" countLabel="Отчётов"/>}/>;
}
