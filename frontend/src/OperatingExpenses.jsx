import {useEffect,useRef,useState} from 'react';
import {Box,BriefcaseBusiness,ChartNoAxesColumn,Info,Package,Pencil,Plus,ReceiptText,Search,Trash2,X} from 'lucide-react';
import {Metric} from './DigitizationLayout';
import ScrollTable from './ScrollTable';
import {amountInCents,categories,removeOriginalSamples,expenseTotals,marketplaces,matchesExpense,moscowToday,scopes,validExpense} from './operating-expenses.mjs';
import './operatingExpenses.css';

const money=cents=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2,minimumFractionDigits:0}).format(cents/100);
const date=value=>value.split('-').reverse().join('.');
const entries=object=>Object.entries(object).map(([value,label])=><option key={value} value={value}>{label}</option>);
const categoryClass=value=>'expense-category expense-category-'+value;
function Marketplace({value}){return <span className={'expense-market expense-market-'+value}>{value==='common'?<><span className="expense-common-dot"/>Общие</>:<><span className="expense-market-mark">{value==='wb'?'wb':'oz'}</span>{marketplaces[value]}</>}</span>}
function readExpenses(key){
 try{
  const saved=localStorage.getItem(key);if(saved===null)return {rows:[],warning:''};
  const data=JSON.parse(saved);
  if(![1,2].includes(data.version)||!Array.isArray(data.rows)||!data.rows.every(validExpense))throw Error();
  if(data.version===2)return {rows:data.rows,warning:''};
  const rows=removeOriginalSamples(data.rows);
  try{localStorage.setItem(key,JSON.stringify({version:2,rows}));return {rows,warning:''}}
  catch{return {rows,warning:'Не удалось сохранить изменения в браузере. После перезагрузки они могут быть недоступны.'}}
 }catch{return {rows:[],warning:'Не удалось прочитать сохранённые расходы. Проверьте доступ браузера к локальному хранилищу.'}}
}

function ExpenseEditor({row,rows,onSave,onClose}){
 const modal=useRef(null),titleInput=useRef(null);const today=moscowToday();
 const [draft,setDraft]=useState(()=>row?{...row,amount:String(row.cents/100).replace('.',',')}:{title:'',amount:'',date:today,category:'content',marketplace:'common',scope:'business',target:'',comment:''});
 const [error,setError]=useState('');
 useEffect(()=>{const dialog=modal.current;dialog.showModal();titleInput.current?.focus();return()=>dialog.close()},[]);
 const set=(key,value)=>{setDraft(current=>({...current,[key]:value}));setError('')};
 const targets=[...new Set(rows.filter(item=>item.scope===draft.scope&&item.target).map(item=>item.target))];
 function submit(event){
  event.preventDefault();const cents=amountInCents(draft.amount);
  if(cents===null){setError('Укажите сумму больше нуля, не более двух знаков после запятой.');return}
  if(!draft.title.trim()){setError('Укажите название расхода.');return}
  if(!draft.date||draft.date>today){setError('Дата расхода не должна быть позже сегодня.');return}
  if(draft.scope!=='business'&&!draft.target.trim()){setError(draft.scope==='product'?'Укажите товар.':'Укажите поставку.');return}
  onSave({id:row?.id||crypto.randomUUID(),date:draft.date,title:draft.title.trim(),cents,category:draft.category,
   marketplace:draft.marketplace,scope:draft.scope,target:draft.scope==='business'?'':draft.target.trim(),comment:draft.comment.trim()});
 }
 return <dialog className="expense-dialog" ref={modal} aria-labelledby="expense-editor-title" onCancel={onClose} onClick={event=>{if(event.target===event.currentTarget)onClose()}}>
  <form onSubmit={submit}>
   <div className="expense-dialog-heading"><div><h2 id="expense-editor-title">{row?'Редактировать расход':'Новый расход'}</h2></div><button type="button" className="expense-icon-button" aria-label="Закрыть форму" onClick={onClose}><X size={20}/></button></div>
   <div className="expense-form-grid">
    <label className="field expense-form-wide">Название<input ref={titleInput} required maxLength={160} value={draft.title} onChange={event=>set('title',event.target.value)} placeholder="Например, дизайн карточки товара"/></label>
    <label className="field">Сумма, ₽<input required inputMode="decimal" maxLength={15} value={draft.amount} onChange={event=>set('amount',event.target.value)} placeholder="0,00"/></label>
    <label className="field">Дата расхода<input type="date" required max={today} value={draft.date} onChange={event=>set('date',event.target.value)}/></label>
    <label className="field expense-category-field">Категория<select aria-label="Категория" value={draft.category} onChange={event=>set('category',event.target.value)}>{entries(categories)}</select></label>
    <label className="field">Маркетплейс<select aria-label="Маркетплейс" value={draft.marketplace} onChange={event=>set('marketplace',event.target.value)}>{entries(marketplaces)}</select></label>
    <label className="field expense-form-wide expense-scope-field">К чему относится<select aria-label="К чему относится" value={draft.scope} onChange={event=>{setDraft(current=>({...current,scope:event.target.value,target:''}));setError('')}}>{entries(scopes)}</select></label>
    {draft.scope!=='business'&&<label className="field expense-form-wide">{draft.scope==='product'?'Товар':'Поставка'}<input aria-label={draft.scope==='product'?'Товар':'Поставка'} list="expense-targets" required maxLength={160} value={draft.target} onChange={event=>set('target',event.target.value)} placeholder={draft.scope==='product'?'Название товара или артикул':'Название поставки'}/><datalist id="expense-targets">{targets.map(value=><option key={value} value={value}/>)}</datalist></label>}
    <label className="field expense-form-wide">Комментарий <textarea rows={3} maxLength={1000} value={draft.comment} onChange={event=>set('comment',event.target.value)} placeholder="Необязательно"/></label>
   </div>
   {error&&<p className="notice" role="alert">{error}</p>}
   <div className="expense-dialog-actions"><button type="button" onClick={onClose}>Отмена</button><button type="submit" className="primary">{row?'Сохранить изменения':'Добавить расход'}</button></div>
  </form>
 </dialog>;
}
function DeleteExpense({row,onDelete,onClose}){
 const modal=useRef(null),cancelButton=useRef(null);useEffect(()=>{const dialog=modal.current;dialog.showModal();cancelButton.current?.focus();return()=>dialog.close()},[]);
 return <dialog className="expense-dialog expense-delete-dialog" ref={modal} aria-labelledby="expense-delete-title" onCancel={onClose}>
  <h2 id="expense-delete-title">Удалить расход?</h2><p>{row.title}</p><strong>{money(row.cents)}</strong>
  <div className="expense-dialog-actions"><button ref={cancelButton} onClick={onClose}>Отмена</button><button className="expense-danger" onClick={()=>onDelete(row.id)}>Удалить расход</button></div>
 </dialog>;
}

export default function OperatingExpenses({userId}){
 // Retain the original storage key to preserve existing user-entered records.
 const today=moscowToday(),key='isk:operating-expenses-demo:v1:'+userId;
 const [initial]=useState(()=>readExpenses(key));const [rows,setRows]=useState(initial.rows),[storageError,setStorageError]=useState(initial.warning);
 const [filters,setFilters]=useState({query:'',from:today.slice(0,7)+'-01',to:today,category:'all',marketplace:'all',scope:'all'});
 const [editor,setEditor]=useState(null),[deleting,setDeleting]=useState(null),[message,setMessage]=useState('');
 const setFilter=(key,value)=>setFilters(current=>({...current,[key]:value}));
 function commit(next){
  setRows(next);
  try{localStorage.setItem(key,JSON.stringify({version:2,rows:next}));setStorageError('')}
  catch{setStorageError('Браузер не разрешил сохранить расходы. Изменения доступны до перезагрузки страницы.')}
 }
 const invalidRange=Boolean(filters.from&&filters.to&&filters.from>filters.to);
 const visible=invalidRange?[]:rows.filter(row=>matchesExpense(row,filters)).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
 const totals=expenseTotals(visible);
 const breakdown=Object.entries(totals.categories).sort((a,b)=>b[1]-a[1]);
 function save(row){
  const exists=rows.some(item=>item.id===row.id);commit(exists?rows.map(item=>item.id===row.id?row:item):[row,...rows]);setEditor(null);
  setMessage((exists?'Изменения сохранены.':'Расход добавлен.')+(matchesExpense(row,filters)?'':' Запись не входит в выбранные фильтры.'));
 }
 function remove(id){commit(rows.filter(row=>row.id!==id));setDeleting(null);setMessage('Расход удалён.')}
 function resetFilters(){setFilters({query:'',from:'',to:'',category:'all',marketplace:'all',scope:'all'})}
 const actions=row=><div className="expense-row-actions"><button className="expense-icon-button" aria-label={'Редактировать '+row.title} onClick={()=>setEditor({row})}><Pencil size={16}/></button><button className="expense-icon-button expense-delete-button" aria-label={'Удалить '+row.title} onClick={()=>setDeleting(row)}><Trash2 size={16}/></button></div>;
 return <div className="operating-expenses">
  <div className="expense-page-heading"><div><div className="expense-title-row"><h1>Операционные расходы</h1></div><p>Упаковка, контент и другие расходы на работу бизнеса.</p></div><button className="primary" onClick={()=>{setEditor({row:null});setMessage('')}}><Plus size={18}/>Добавить расход</button></div>
  <div className="expense-storage-note"><Info size={18}/><span>Записи сохраняются только в этом браузере.</span></div>
  {storageError&&<p className="notice" role="status">{storageError}</p>}{message&&<div className="expense-feedback" role="status">{message}<button className="expense-icon-button" aria-label="Скрыть сообщение" onClick={()=>setMessage('')}><X size={16}/></button></div>}
  <section className="panel expense-filters" aria-label="Фильтры расходов">
   <label className="field expense-query">Поиск<span className="expense-search-input"><Search size={16}/><input aria-label="Поиск расходов" value={filters.query} onChange={event=>setFilter('query',event.target.value)} placeholder="Название, товар или поставка"/></span></label>
   <div className="expense-date-fields"><label className="field">С даты<input type="date" aria-label="Начало периода расходов" value={filters.from} max={today} onChange={event=>setFilter('from',event.target.value)}/></label><span aria-hidden="true">—</span><label className="field">По дату<input type="date" aria-label="Конец периода расходов" value={filters.to} max={today} onChange={event=>setFilter('to',event.target.value)}/></label></div>
   <label className="field">Категория<select aria-label="Категория" value={filters.category} onChange={event=>setFilter('category',event.target.value)}><option value="all">Все категории</option>{entries(categories)}</select></label>
   <label className="field">Маркетплейс<select aria-label="Маркетплейс" value={filters.marketplace} onChange={event=>setFilter('marketplace',event.target.value)}><option value="all">Все расходы</option>{entries(marketplaces)}</select></label>
   <label className="field">Привязка<select aria-label="Привязка" value={filters.scope} onChange={event=>setFilter('scope',event.target.value)}><option value="all">Все привязки</option>{entries(scopes)}</select></label>
   <button className="expense-filter-reset" onClick={resetFilters}>Сбросить</button>
   {invalidRange&&<p className="expense-filter-error" role="alert">Начало периода должно быть не позже окончания.</p>}
  </section>
  <div className="expense-metrics"><Metric label="Всего расходов" value={totals.total} format={money} icon={ReceiptText} note={visible.length+' записей по фильтрам'}/><Metric label="На товары" value={totals.product} format={money} icon={Package}/><Metric label="На поставки" value={totals.shipment} format={money} icon={Box}/><Metric label="На весь бизнес" value={totals.business} format={money} icon={BriefcaseBusiness}/></div>
  <div className="expense-content">
   <section className="panel expense-journal" aria-labelledby="expense-journal-title"><div className="expense-panel-heading"><h2 id="expense-journal-title">Журнал расходов</h2><span>{visible.length} записей</span></div>
    {!visible.length?<div className="expense-empty"><ReceiptText size={32}/><h3>{rows.length?'Нет расходов по фильтрам':'Расходов пока нет'}</h3><p>{rows.length?'Измените период или условия поиска.':'Добавьте первый расход.'}</p><button onClick={rows.length?resetFilters:()=>setEditor({row:null})}>{rows.length?'Показать все расходы':'Добавить расход'}</button></div>:<>
     <div className="expense-desktop-table"><ScrollTable label="Журнал операционных расходов"><table><thead><tr><th>Дата</th><th>Расход</th><th>Маркетплейс</th><th className="expense-amount">Сумма</th><th><span className="expense-sr-only">Действия</span></th></tr></thead><tbody>{visible.map(row=><tr key={row.id}><td className="expense-date-cell"><time dateTime={row.date}>{date(row.date)}</time></td><td><strong className="expense-row-title">{row.title}</strong><span className={categoryClass(row.category)}>{categories[row.category]}</span><small className="expense-target">{row.scope==='business'?'Весь бизнес':scopes[row.scope]+': '+row.target}</small>{row.comment&&<small className="expense-comment">{row.comment}</small>}</td><td><Marketplace value={row.marketplace}/></td><td className="expense-amount"><strong>{money(row.cents)}</strong></td><td>{actions(row)}</td></tr>)}</tbody></table></ScrollTable></div>
     <ul className="expense-mobile-list">{visible.map(row=><li key={row.id}><div className="expense-mobile-top"><time dateTime={row.date}>{date(row.date)}</time><Marketplace value={row.marketplace}/></div><strong className="expense-row-title">{row.title}</strong><span className={categoryClass(row.category)}>{categories[row.category]}</span><p className="expense-target">{row.scope==='business'?'Весь бизнес':scopes[row.scope]+': '+row.target}</p>{row.comment&&<p className="expense-comment">{row.comment}</p>}<div className="expense-mobile-bottom"><strong>{money(row.cents)}</strong>{actions(row)}</div></li>)}</ul>
    </>}
   </section>
   <aside className="panel expense-breakdown" aria-labelledby="expense-breakdown-title"><div className="expense-panel-heading"><h2 id="expense-breakdown-title">По категориям</h2><ChartNoAxesColumn size={18}/></div>{breakdown.length?breakdown.map(([category,cents])=><div className="expense-breakdown-row" key={category}><div><span>{categories[category]}</span><strong>{money(cents)}</strong></div><div className="expense-bar"><span className={'expense-bar-'+category} style={{width:100*cents/totals.total+'%'}}/></div><small>{new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1}).format(100*cents/totals.total)}% расходов</small></div>):<p className="muted">Нет данных за выбранный период.</p>}<div className="expense-breakdown-total"><span>Итого</span><strong>{money(totals.total)}</strong></div></aside>
  </div>
  {editor&&<ExpenseEditor key={editor.row?.id||'new'} row={editor.row} rows={rows} onSave={save} onClose={()=>setEditor(null)}/>}
  {deleting&&<DeleteExpense row={deleting} onDelete={remove} onClose={()=>setDeleting(null)}/>}
 </div>;
}
