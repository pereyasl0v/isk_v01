import {useEffect,useId,useRef,useState} from 'react';
import {Check,ChevronDown,Copy,TriangleAlert} from 'lucide-react';
import {copyOrderNumber,historyDateParts,shortOrderNumber} from './history-card.mjs';
import './historyOrderCard.css';

export function OrderNumber({value,compact=false}){
 const [result,setResult]=useState(''),timer=useRef(null),current=useRef(value);
 current.current=value;
 useEffect(()=>{current.current=value;setResult('');return()=>{clearTimeout(timer.current);current.current=null}},[value]);
 async function copy(event){
  event.stopPropagation();clearTimeout(timer.current);
  let next;try{await copyOrderNumber(value);next='copied'}catch{next='error'}
  if(current.current!==value)return;
  setResult(next);timer.current=setTimeout(()=>setResult(''),2000);
 }
 const Icon=result==='copied'?Check:result==='error'?TriangleAlert:Copy;
 return <span className={'history-copy-wrap'+(compact?' history-copy-compact':'')}>
  <button type="button" className={'history-number history-number-'+(result||'idle')} onClick={copy} disabled={!value}
   aria-label="Скопировать номер заказа" title={result==='error'?'Не удалось скопировать. Попробуйте ещё раз.':'Скопировать полный номер'}>
   <span className="history-number-text">{shortOrderNumber(value,compact)}</span><Icon size={13} aria-hidden="true"/>
  </button><span className="history-visually-hidden" role="status">{result==='copied'?'Номер скопирован':result==='error'?'Не удалось скопировать номер':''}</span>
 </span>;
}

export default function HistoryOrderCard({row,columns,statusLabel}){
 const [expanded,setExpanded]=useState(false),id=useId();
 const parts=historyDateParts(row.event_date);
 return <article className="history-order-card">
  <div className="history-card-compact">
   <div className="history-card-model"><span>{row.scheme==='unknown'?'—':row.scheme||'—'}</span><span>{parts.date}</span></div>
   <div className="history-card-heading"><strong>{row.items||'Состав не указан'}</strong><span className="history-card-units">{number(row.units)} шт.</span></div>
   <div className="history-card-meta"><time dateTime={row.event_date||undefined}>{parts.time}</time><span className="history-card-status">{statusLabel(row.status)}</span><OrderNumber value={row.number} compact/></div>
   <button type="button" className="history-card-expand" aria-label={expanded?'Свернуть подробности заказа':'Показать подробности заказа'}
    aria-expanded={expanded} aria-controls={id} onClick={()=>setExpanded(value=>!value)}><ChevronDown size={16} aria-hidden="true"/></button>
  </div>
  {expanded&&<dl className="history-card-details" id={id}>{columns.filter(column=>column[0]!=='number').map(column=><div key={column[0]}><dt>{column[1]}</dt><dd>{column[2]?column[2](row[column[0]],row):String(row[column[0]]??'—')}</dd></div>)}</dl>}
 </article>;
}
const number=value=>value==null?'—':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(value);
