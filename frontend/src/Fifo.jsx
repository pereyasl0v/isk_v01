import React,{useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {displayDate} from './market/receipt.mjs';
import {num} from './catalog.mjs';
import {loadLedger} from './fifo.mjs';
import './fifo.css';

const rub=value=>value==null?'—':num(value)+' ₽';
export default function Fifo({api,id,days}){
 const [result,set]=useState({});
 useEffect(()=>{
  let active=true;
  set({});
  loadLedger(api,id).then(data=>{if(active)set({data})})
   .catch(error=>{if(active)set({error})});
  return ()=>{active=false};
 },[api,id]);
 if(result.error)return <p role="alert">{result.error.message}</p>;
 const {data}=result;
 if(data===undefined)return <p role="status">Сверяем приёмки и продажи…</p>;
 if(!data)return <p>За завершённые дни нет принятых годных единиц.</p>;
 const from=days[0],to=days.at(-1);
 const selected=data.daily.filter(r=>r.day>=from&&r.day<=to).reverse();
 const amount=selected.reduce((sum,r)=>sum+r.cents,0);
 const warnings=Object.entries(data.missing).map(([name,n])=>name+' · без данных '+n+' дн.');
 if(data.live)warnings.push('Оперативные данные за '+data.live+' дн.');
 return <section className="fifo">
  <header><b>Движение товара</b><span>{displayDate(data.lots[0].receivedOn)} — {displayDate(data.end)}</span></header>
  {warnings.length>0&&<div role="status">Предварительно · {warnings.join(' · ')}</div>}
  <div className="fifo-summary">
   <span>Остаток по расчёту<b>{num(data.balance)} шт.</b></span>
   <span>Следующая единица<b>{rub(data.current)}</b></span>
   <span>Оценка остатка<b>{rub(data.value)}</b></span>
  </div>
  <div>Принято {num(data.accepted)} шт. · Продано за вычетом возвратов {num(data.sold)} шт.
   {Object.entries(data.totals).map(([market,n])=><span key={market}> · {market} {num(n)}</span>)}</div>
  <details open>
   <summary><span>Себестоимость продаж</span><strong>{rub(amount/100)}</strong>
    <small>{displayDate(from)} — {displayDate(to)} · WB {rub(selected.reduce((s,r)=>s+r.channels.WB,0)/100)} · Ozon {rub(selected.reduce((s,r)=>s+r.channels.Ozon,0)/100)}</small>
   </summary>
   {!selected.length?<p>Нет списаний за выбранный период</p>:<div className="fifo-events">
    <table aria-label="Себестоимость по датам продаж"><thead><tr><th>Дата</th><th>Партия · шт. × ₽</th><th>Итого</th></tr></thead>
    <tbody>{selected.map(r=><tr key={r.day}>
     <td>{displayDate(r.day)}<small className="fifo-sub">WB {num(r.sales.WB)} · Ozon {num(r.sales.Ozon)}</small></td>
     <td>{r.parts.length?r.parts.map((p,i)=><div key={i}>{p.qty} × {num(p.price)}<small className="fifo-sub">{p.name}</small></div>):'Взаимозачёт'}</td>
     <td><b>{rub(r.cents/100)}</b><small className="fifo-sub">WB {rub(r.channels.WB/100)}<br/>Ozon {rub(r.channels.Ozon/100)}</small></td>
    </tr>)}</tbody></table>
   </div>}
  </details>
  <b>История партий FIFO</b>
  {data.lots.map(lot=><details key={lot.id+':'+lot.line}>
   <summary><span>{lot.name} · {displayDate(lot.receivedOn)}</span>
    <strong>{num(lot.remaining)} из {num(lot.actual.good)} шт.</strong>
    <small>{rub(lot.actual.costPerUnit)}/шт. · Остаток {rub(lot.remaining*lot.actual.costPerUnit)}</small></summary>
   <Link to={'/purchase-shipments/'+encodeURIComponent(lot.id)}>Открыть поставку ↗</Link>
   {lot.events.length===0?<p>Списаний пока нет</p>:<div className="fifo-events">
    <table><thead><tr><th>Дата</th><th>Движение, шт.</th><th>Остаток, шт.</th></tr></thead>
    <tbody>{lot.events.map(e=><tr key={e.day}><td>{displayDate(e.day)}</td><td>{e.qty<0?'+':''}{num(-e.qty)}</td><td>{num(e.balance)}</td></tr>)}</tbody></table>
   </div>}
  </details>)}
  <small>Оценка по дневным итогам. Если возвратов больше, чем продаж, разница восстанавливается в последней списанной партии. Исходная партия возврата в сводке не указана.</small>
 </section>;
}
