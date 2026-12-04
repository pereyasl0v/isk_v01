import {createContext, useContext} from 'react';
import {ArrowDownRight, ArrowUpRight, CalendarDays, Minus, WalletCards} from 'lucide-react';
import {comparisonTone} from './digitization-comparison.mjs';
import './digitizationCached.css';

const nf = new Intl.NumberFormat('ru-RU', {maximumFractionDigits:2});
const money = value => value == null || !Number.isFinite(Number(value)) ? '—' : `${nf.format(Number(value))} ₽`;

export const ComparisonVisibilityContext=createContext(true);

export function Metric({label,value,note,icon:Icon=WalletCards,format=money,comparison,direction='higher'}){
 const showComparison=useContext(ComparisonVisibilityContext);
 const tone=comparisonTone(comparison,direction);
 return <div className="metric"><div className="metric-top"><span>{label}</span><Icon size={19}/></div><strong>{format(value)}</strong>{note!==undefined&&note!==null&&note!==''&&<small>{note}</small>}
  {showComparison&&comparison&&<div className={'metric-comparison '+tone}>
   <div className="metric-comparison-top">
    <span className="metric-comparison-previous">ПРЕДЫДУЩИЙ ПЕРИОД</span>
    <strong>{format(comparison.previous)}</strong>
   </div>
   <div className="metric-comparison-change">
    <strong className="metric-comparison-delta">{comparison.delta>0?'+':''}{format(comparison.delta)}</strong>
    <span className="metric-comparison-percent">{comparison.changePercent===null?(comparison.fromZero?'с нуля':'без базы'):`${comparison.changePercent>0?'+':''}${nf.format(comparison.changePercent)}%`}</span>
    <span className="metric-comparison-arrow">{comparison.trend==='up'?<ArrowUpRight size={19}/>:comparison.trend==='down'?<ArrowDownRight size={19}/>:<Minus size={18}/>}</span>
   </div>
  </div>}
 </div>
}

export function DigitizationPage({period, children}) {
 return <div className="digitization-cache-page">
  <div className="digitization-cache-header">
   <div className="digitization-cache-title"><h1>Оцифровка</h1></div>
   {period}
  </div>
  {children}
 </div>;
}

export function DigitizationPeriodCard({children, status}) {
 return <section className="digitization-period-card" aria-label="Период отчёта">
  <div className="digitization-period-caption"><CalendarDays size={16}/><span>Период отчёта</span></div>
  <div className="digitization-period-controls">{children}</div>
  {status}
 </section>;
}

export function DigitizationLayout({header, metrics, products, expenses, operations}) {
 return <>
  {header}
  {metrics && <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 my-6">{metrics}</div>}
  {products}
  {expenses}
  {operations}
 </>;
}

export function DigitizationSection({title, actions, children, last=false}) {
 return <section className={last ? 'panel' : 'panel mb-5'}>
  <div className="panel-title"><h3>{title}</h3>{actions}</div>
  {children}
 </section>;
}
