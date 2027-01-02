import React,{useEffect,useState} from 'react';
import {ChevronDown,History} from 'lucide-react';
import {num} from './catalog.mjs';
import './wbStockHistory.css';

const stamp=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
const columns=[['toBuyer','К покупателям'],['fromBuyer','Возвраты в пути'],['available','Доступно WB'],['transit','Приёмка FBW'],['seller','Склад FBS']];
function Value({value,delta}){
 return <span>{num(value)}{delta!=null&&delta!==0&&<em>{delta>0?'+':''}{num(delta)}</em>}</span>;
}
function Timeline({api,card}){
 const [pages,setPages]=useState([null]), [data,setData]=useState(null), [error,setError]=useState('');
 const [retry,setRetry]=useState(0);
 const before=pages.at(-1);
 useEffect(()=>{
  let active=true;
  setData(null);setError('');
  api('/catalog/wb-history/'+encodeURIComponent(card.account)+'/'+encodeURIComponent(card.id)+(before?'?before='+before:''))
   .then(result=>{if(active)setData(result)}).catch(e=>{if(active)setError(e.message)});
  return ()=>{active=false};
 },[api,card.account,card.id,before,retry]);
 if(error)return <p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>Повторить</button></p>;
 if(!data)return <p role="status">Загружаем историю…</p>;
 if(!data.rows.length)return <p>Пока нет снимков остатков WB.</p>;
 return <>
  <div className="wb-hist-scroll" tabIndex={0}>
   <table aria-label="Снимки остатков WB">
    <thead><tr><th>Москва</th><th>Принято FBS<br/>за интервал</th><th>У WB<br/>по FBS</th>{columns.map(([key,label])=><th key={key}>{label}</th>)}</tr></thead>
    <tbody>{data.rows.map(row=><tr key={row.id}>
     <td>{stamp.format(new Date(row.at))}</td>
     <td><b>{num(row.received)}</b>{row.firstSeen>0&&<small>Впервые видно {num(row.firstSeen)}</small>}</td>
     <td><Value value={row.accepted} delta={row.delta.accepted}/>{row.closed>0&&<small>Закрыто {num(row.closed)}</small>}</td>
     {columns.map(([key])=><td key={key}><Value value={row[key]} delta={row.delta[key]}/></td>)}
    </tr>)}</tbody>
   </table>
  </div>
  <p>«Принято FBS» — переход из ожидания в приёмку WB или ПВЗ между снимками. Уже принятые при первом появлении показаны отдельно. Прочерк означает нехватку данных.</p>
  {(before||data.before)&&<footer><button disabled={!before} onClick={()=>setPages(p=>p.slice(0,-1))}>Новее</button>
   <button disabled={!data.before} onClick={()=>setPages(p=>[...p,data.before])}>Раньше</button></footer>}
 </>;
}
export default function WbStockHistory({api,card,updated}){
 const [open,setOpen]=useState(false);
 return <details className="wb-hist" onToggle={e=>setOpen(e.currentTarget.open)}>
  <summary><History size={16}/>История остатков WB и приёмки FBS<ChevronDown size={16}/></summary>
  {open&&<Timeline key={updated} api={api} card={card}/>}
 </details>;
}
