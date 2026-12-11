import {useEffect,useId,useState} from 'react';
import {BarChart3,Search} from 'lucide-react';
import HistoryOrderCard,{OrderNumber} from './HistoryOrderCard';
import {shipmentStatusSummary} from './shipment-status-summary.mjs';

const number=value=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(value);

export default function MarketplaceHistory({title,entries,schemes,schemeLabel,allSchemesLabel,statusLabel,
 columns,Table,resetKey,summaryOptions,footnote,warning,searchPlaceholder='Номер отправления',totalLabel='Отправления'}){
 const [query,setQuery]=useState(''),[status,setStatus]=useState(''),[scheme,setScheme]=useState('all');
 const [expanded,setExpanded]=useState(false);
 const id=useId();
 useEffect(()=>{setQuery('');setStatus('');setScheme('all')},[resetKey]);
 const scoped=entries.filter(row=>scheme==='all'||row.scheme===scheme);
 const rows=scoped.filter(row=>String(row.number||'').toLocaleLowerCase('ru-RU').includes(query.trim().toLocaleLowerCase('ru-RU'))&&(!status||row.status===status));
 const summary=shipmentStatusSummary(scoped,summaryOptions);
 const statuses=[...new Set(scoped.map(row=>row.status).filter(Boolean))].sort();
 return <section className="panel marketplace-history">
  <div className="history-overview-header">
   <div className="history-overview-title"><h3>{title}</h3></div>
   <aside className="history-status-preview" aria-label="Статусы за выбранный период">
    <div className="history-status-figures">
     {summary.preview.map(item=><div className="history-status-figure" key={item.key}>
      <span><i aria-hidden="true" style={{backgroundColor:item.color}}/>{item.label}</span><strong>{number(item.count)}</strong>
     </div>)}
    </div>
    <button type="button" className="history-status-toggle" onClick={()=>setExpanded(value=>!value)}
     aria-expanded={expanded} aria-controls={id} title={expanded?'Свернуть диаграмму':'Развернуть диаграмму статусов'}>
     <span className="history-status-ring" style={{background:summary.gradient}} aria-hidden="true"><span>{number(summary.total)}</span></span>
     <span className="history-status-toggle-label">{expanded?'Свернуть':totalLabel} <BarChart3 size={14}/></span>
    </button>
   </aside>
  </div>
  {expanded&&<section className="history-status-expanded" id={id} aria-label="Подробная диаграмма статусов">
   <div className="history-status-expanded-heading"><div><strong>Распределение статусов</strong></div><span>Всего: {number(summary.total)}</span></div>
   <div className="history-status-bars">{summary.items.map(item=><div className="history-status-bar-row" key={item.key}>
    <span className="history-status-bar-label"><i aria-hidden="true" style={{backgroundColor:item.color}}/>{item.label}</span>
    <div className="history-status-bar-track" aria-hidden="true"><div style={{width:item.percentage+'%',backgroundColor:item.color}}/></div>
    <span className="history-status-bar-value">{number(item.count)} <small>({item.percentage.toFixed(1)}%)</small></span>
   </div>)}</div>
   {footnote&&<p className="history-status-footnote">{footnote}</p>}
  </section>}
  {warning&&<div className="notice" role="status">{warning}</div>}
  <div className="filters">
   <label className="search"><Search size={17}/><input aria-label={searchPlaceholder} placeholder={searchPlaceholder} value={query} onChange={event=>setQuery(event.target.value)}/></label>
   <select aria-label={schemeLabel} value={scheme} onChange={event=>{setScheme(event.target.value);setStatus('')}}>
    <option value="all">{allSchemesLabel}</option>{schemes.map(([value,label])=><option key={value} value={value}>{label}</option>)}
   </select>
   <select aria-label="Статус" value={status} onChange={event=>setStatus(event.target.value)}><option value="">Все статусы</option>
    {statuses.map(value=><option key={value} value={value}>{statusLabel(value)}</option>)}
   </select>
  </div>
  <div className="fbo-history-table"><Table key={[resetKey,scheme,status,query].join(':')} label={title} rows={rows}
   pageSize={8} showPaginationSummary="pages" columns={columns.map(column=>column[0]==='number'?[column[0],column[1],value=><OrderNumber value={value}/>]:column)}
   renderMobileRow={row=><HistoryOrderCard row={row} columns={columns} statusLabel={statusLabel}/>}/></div>
 </section>;
}
