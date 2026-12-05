import {useState} from 'react';
import {Boxes, ChevronDown, Search} from 'lucide-react';
import ScrollTable from './ScrollTable';

const format = new Intl.NumberFormat('ru-RU', {maximumFractionDigits:2});
const hasValue = value => value !== null && value !== undefined && value !== '';

function WarehouseList({rows, columns, note}) {
 const [showAll,setShowAll]=useState(false);
 const available=columns.filter(([key])=>rows.some(row=>hasValue(row[key])));
 const ordered=[...rows].sort((a,b)=>
  (Number(b[columns[0][0]])||0)-(Number(a[columns[0][0]])||0)||
  (a.warehouse_name||'').localeCompare(b.warehouse_name||'','ru'));
 const visible=showAll?ordered:ordered.slice(0,6);
 return <div className="stock-warehouse-list">
  <div className="stock-warehouse-heading"><strong>Остатки по складам</strong></div>
  {note&&<p className="stock-raw-note">{note}</p>}
  <ScrollTable label="Остатки по складам" stickyColumn={available.length>3}>
   <table className={'stock-warehouse-table'+(available.length>3?' stock-warehouse-wide':'')}>
    <thead><tr><th scope="col">Склад</th>{available.map(([key,label])=><th scope="col" key={key}>{label}</th>)}</tr></thead>
    <tbody>{visible.map((row,i)=><tr key={row.rowKey ?? i}>
     <td title={hasValue(row.warehouse_id)?'ID '+row.warehouse_id:undefined}>{hasValue(row.warehouse_name)?row.warehouse_name:'—'}</td>
     {available.map(([key,,display=format.format])=><td key={key}>{hasValue(row[key])?display(row[key]):''}</td>)}
    </tr>)}</tbody>
   </table>
  </ScrollTable>
  {ordered.length>6&&<button type="button" className="stock-quiet-button stock-show-all" aria-expanded={showAll}
   onClick={()=>setShowAll(value=>!value)}>{showAll?'Свернуть список':'Показать все ('+format.format(ordered.length)+')'}
   <ChevronDown size={14} aria-hidden="true"/>
  </button>}
 </div>;
}

export default function StockInventoryLayout({
 title, mode, modes, setMode, modeLabel, query, setQuery, only, setOnly, onlyLabel,
 groups, columns, totalLabel, note, updatedAt, actions, emptyTitle, emptyHelp,
}) {
 return <section className="panel stock-panel">
  <div className="stock-page-heading">
   <h3>{title}</h3>
   <div className="stock-heading-controls marketplace-actions">
    {modes.length>0&&<div className="stock-mode" role="group" aria-label={modeLabel}>
     {modes.map(([value,label])=><button type="button" key={String(value)} aria-pressed={mode===value}
      className={mode===value?'selected':''} onClick={()=>setMode(value)}>{label}</button>)}
    </div>}
    {actions}
   </div>
  </div>
  <div className="stock-page-controls">
   <label className="search"><Search size={17}/><input aria-label="Поиск" value={query}
    onChange={event=>setQuery(event.target.value)} placeholder="Название, артикул или склад"/></label>
   <label className="check"><input type="checkbox" checked={only}
    onChange={event=>setOnly(event.target.checked)}/> {onlyLabel}</label>
  </div>
  {updatedAt&&<p className="stock-updated">Обновлено {new Date(updatedAt).toLocaleString('ru-RU')}</p>}
  {!groups.length?<div className="empty"><Boxes size={34}/><h3>{emptyTitle}</h3><p>{emptyHelp}</p></div>:
   <div className="fbo-stock-list">{groups.map(group=><details className="stock-product-card" key={group.key}>
    <summary className="stock-product-summary">
     <div className="stock-product-name">{hasValue(group.name)&&<strong>{group.name}</strong>}{hasValue(group.article)&&<span>Артикул: {group.article}</span>}</div>
     <div className="stock-product-total">{hasValue(group.total)&&<>
      <strong>{format.format(group.total)} <small>ед.</small></strong><span>{totalLabel}</span>
     </>}</div>
     <div className="stock-product-warehouses">{hasValue(group.warehouseCount)&&<>
      <strong>{format.format(group.warehouseCount)}</strong><span>складов в списке</span>
     </>}</div>
     <ChevronDown className="stock-product-chevron" size={17} aria-hidden="true"/>
    </summary>
    <div className="stock-product-details"><WarehouseList key={String(mode)} rows={group.visible} columns={columns} note={note}/></div>
   </details>)}</div>}
 </section>;
}
