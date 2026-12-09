import {useEffect,useRef,useState} from 'react';
import {Box,BriefcaseBusiness,ChartNoAxesColumn,Info,Paperclip,Package,Pencil,Plus,ReceiptText,Search,Trash2,X} from 'lucide-react';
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
  return {rows:data.version===1?removeOriginalSamples(data.rows):data.rows,warning:''};
 }catch{return {rows:[],warning:'Не удалось прочитать старые расходы из браузера. Серверный журнал доступен; локальные записи сохранены без изменений.'}}

}

const receiptAccept='.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.doc,.docx,.xls,.xlsx,.xml,.txt,.csv';
const clipboardImageExtensions={'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','image/heic':'.heic','image/heif':'.heif'};
function transferFiles(transfer){
 const files=Array.from(transfer?.files||[]);
 return files.length?files:Array.from(transfer?.items||[]).filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter(Boolean);
}
function pastedReceipt(file){
 const extension=clipboardImageExtensions[file.type];
 return extension&&(!file.name||/^image\.[a-z0-9]+$/i.test(file.name)||!receiptAccept.split(',').includes('.'+file.name.split('.').pop().toLowerCase()))
  ?new File([file],'Скриншот-'+crypto.randomUUID()+extension,{type:file.type,lastModified:file.lastModified}):file;
}
function carriesFiles(transfer){return Array.from(transfer?.types||[]).includes('Files')||Array.from(transfer?.items||[]).some(item=>item.kind==='file')||Boolean(transfer?.files?.length)}
const fileSize=size=>size<1024*1024?Math.max(1,Math.round(size/1024))+' КБ':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1}).format(size/1024/1024)+' МБ';
const receiptUrl=(expense,id)=>'/api/expenses/'+encodeURIComponent(expense)+'/documents/'+encodeURIComponent(id);
function ReceiptLinks({row}){
 return row.documents?.length?<div className="expense-receipt-links">{row.documents.map(doc=><a key={doc.id} href={receiptUrl(row.id,doc.id)} target="_blank" rel="noopener noreferrer" title={doc.name}><Paperclip size={13}/><span>{doc.name}</span></a>)}</div>:null;
}
async function uploadReceipt(expense,item){
 const response=await fetch('/api/expenses/'+encodeURIComponent(expense)+'/documents',{
  method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/octet-stream','X-Local-App':'fbo','X-File-Name':encodeURIComponent(item.file.name),'X-Upload-Id':item.id},body:item.file});
 const data=await response.json();if(!response.ok)throw new Error(data.detail||'Не удалось загрузить чек.');return data;
}

function ExpenseEditor({row,rows,onSave,onClose}){
 const modal=useRef(null),titleInput=useRef(null),fileInput=useRef(null),form=useRef(null),confirmModal=useRef(null),continueButton=useRef(null),outsidePress=useRef(false),dragDepth=useRef(0);const today=moscowToday();
 const [draft,setDraft]=useState(()=>row?{...row,amount:String(row.cents/100).replace('.',',')}:{title:'',amount:'',date:today,category:'content',marketplace:'common',scope:'business',target:'',comment:''});
 const initialDraft=useRef(draft);
 const [dragging,setDragging]=useState(false);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [expenseId]=useState(()=>row?.id||crypto.randomUUID()),[files,setFiles]=useState([]),[removed,setRemoved]=useState([]);
 const documents=rows.find(item=>item.id===expenseId)?.documents||row?.documents||[];
 const savedDocuments=documents.filter(item=>!removed.includes(item.id));
 const pending=files.filter(item=>!documents.some(doc=>doc.id===item.id));
 function selectFiles(event){
  const chosen=Array.from(event.target.files||[]);event.target.value='';addFiles(chosen);
 }
 function pasteFiles(event){
  const chosen=transferFiles(event.clipboardData);
  if(!chosen.length)return;
  event.preventDefault();
  if(!busy&&!confirmModal.current.open)addFiles(chosen.map(pastedReceipt));
 }
 function dragEnter(event){
  if(!carriesFiles(event.dataTransfer))return;
  event.preventDefault();
  dragDepth.current+=1;
  if(!busy&&!confirmModal.current.open)setDragging(true);
 }
 function dragOver(event){
  if(!carriesFiles(event.dataTransfer))return;
  event.preventDefault();event.dataTransfer.dropEffect=busy||confirmModal.current.open?'none':'copy';
 }
 function dragLeave(){
  dragDepth.current=Math.max(0,dragDepth.current-1);
  if(!dragDepth.current)setDragging(false);
 }
 function dropFiles(event){
  dragDepth.current=0;setDragging(false);
  if(!carriesFiles(event.dataTransfer))return;
  event.preventDefault();
  if(!busy&&!confirmModal.current.open)addFiles(transferFiles(event.dataTransfer));
 }
 function addFiles(chosen){
  if(busy||!chosen.length)return;
  if(chosen.some(file=>!file.size||file.size>15*1024*1024)){setError('Выберите непустые файлы размером до 15 МБ каждый.');return}
  if(chosen.some(file=>file.name.length>180||!receiptAccept.split(',').includes('.'+file.name.split('.').pop().toLowerCase()))){setError('Выберите PDF, фотографию или документ с чеком. Имя файла — до 180 символов.');return}
  const sameFile=(a,b)=>a.name===b.name&&a.size===b.size&&a.lastModified===b.lastModified;
  const unique=chosen.filter((file,index)=>!files.some(item=>sameFile(item.file,file))&&!chosen.slice(0,index).some(other=>sameFile(other,file)));
  if(savedDocuments.length+pending.length+unique.length>10){setError('К расходу можно прикрепить максимум 10 файлов.');return}
  setFiles(current=>[...current,...unique.map(file=>({id:crypto.randomUUID(),file}))]);setError('');
 }
 useEffect(()=>{const dialog=modal.current,confirmation=confirmModal.current;dialog.showModal();titleInput.current?.focus();return()=>{confirmation.close();dialog.close()}},[]);
 const hasChanges=Object.keys(initialDraft.current).some(key=>draft[key]!==initialDraft.current[key])||files.length>0||removed.length>0;
 function requestClose(){
  if(busy||confirmModal.current.open)return;
  if(!hasChanges){onClose();return}
  confirmModal.current.showModal();continueButton.current?.focus();
 }
 function continueEditing(){confirmModal.current.close()}
 function saveAndClose(){continueEditing();form.current?.requestSubmit()}
 function discardChanges(){continueEditing();onClose()}
 function isOutside(event){
  if(event.target!==event.currentTarget)return false;
  const {left,right,top,bottom}=event.currentTarget.getBoundingClientRect();
  return event.clientX<left||event.clientX>right||event.clientY<top||event.clientY>bottom;
 }
 const set=(key,value)=>{setDraft(current=>({...current,[key]:value}));setError('')};
 const targets=[...new Set(rows.filter(item=>item.scope===draft.scope&&item.target).map(item=>item.target))];
 async function submit(event){
  event.preventDefault();if(busy)return;const cents=amountInCents(draft.amount);
  if(cents===null){setError('Укажите сумму больше нуля, не более двух знаков после запятой.');return}
  if(!draft.title.trim()){setError('Укажите название расхода.');return}
  if(!draft.date||draft.date>today){setError('Дата расхода не должна быть позже сегодня.');return}
  if(draft.scope!=='business'&&!draft.target.trim()){setError(draft.scope==='product'?'Укажите товар.':'Укажите поставку.');return}
  setBusy(true);try{await onSave({id:expenseId,date:draft.date,title:draft.title.trim(),cents,category:draft.category,
   marketplace:draft.marketplace,scope:draft.scope,target:draft.scope==='business'?'':draft.target.trim(),comment:draft.comment.trim()},files,removed);}catch(error){setError(error.message||'Не удалось сохранить расход. Повторите попытку.')}finally{setBusy(false)}
 }
 return <>
 <dialog className="expense-dialog" ref={modal} aria-labelledby="expense-editor-title" onPaste={pasteFiles} onDragEnter={dragEnter} onDragOver={dragOver} onDragLeave={dragLeave} onDrop={dropFiles} onCancel={event=>{if(event.target!==event.currentTarget)return;event.preventDefault();requestClose()}} onPointerDown={event=>{outsidePress.current=isOutside(event)}} onClick={event=>{const outside=outsidePress.current&&isOutside(event);outsidePress.current=false;if(outside)requestClose()}}>
  <form ref={form} onSubmit={submit}>
   <div className="expense-dialog-heading"><div><h2 id="expense-editor-title">{row?'Редактировать расход':'Новый расход'}</h2></div><button type="button" className="expense-icon-button" aria-label="Закрыть форму" disabled={busy} onClick={requestClose}><X size={20}/></button></div>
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
   <section className="expense-receipts" aria-label="Чеки и документы">
    <div className="expense-receipts-heading"><h3>Чеки и документы</h3><button type="button" className="expense-attach-button" disabled={busy} onClick={()=>fileInput.current?.click()}><Paperclip size={16}/>Прикрепить файлы</button><input ref={fileInput} hidden type="file" multiple accept={receiptAccept} aria-label="Прикрепить чеки" disabled={busy} onChange={selectFiles}/></div>
    <button type="button" className={'expense-drop-zone'+(dragging?' is-dragging':'')} disabled={busy} onClick={()=>fileInput.current?.click()}>
     <Paperclip size={18}/><span><strong>{dragging?'Отпустите файлы, чтобы прикрепить':'Перетащите файлы сюда'}</strong><small>или вставьте фото / скриншот через Ctrl+V (⌘+V на Mac)</small></span>
    </button>
    <p className="expense-receipt-hint">PDF, фото или документы · до 15 МБ каждый · не более 10 файлов</p>
    {(savedDocuments.length>0||pending.length>0)&&<ul className="expense-receipt-list">
     {savedDocuments.map(doc=><li key={doc.id}><Paperclip size={16}/><a href={receiptUrl(expenseId,doc.id)} target="_blank" rel="noopener noreferrer" title={doc.name}>{doc.name}</a><small>{fileSize(doc.size)}</small><button type="button" className="expense-icon-button" disabled={busy} aria-label={'Убрать '+doc.name} onClick={()=>{setRemoved(current=>[...current,doc.id]);setFiles(current=>current.filter(item=>item.id!==doc.id))}}><X size={16}/></button></li>)}
     {pending.map(item=><li key={item.id}><Paperclip size={16}/><span title={item.file.name}>{item.file.name}</span><small>{fileSize(item.file.size)}</small><button type="button" className="expense-icon-button" disabled={busy} aria-label={'Убрать '+item.file.name} onClick={()=>setFiles(current=>current.filter(file=>file.id!==item.id))}><X size={16}/></button></li>)}
    </ul>}
    {removed.length>0&&<button type="button" className="expense-receipt-undo" disabled={busy} onClick={()=>setRemoved([])}>Отменить удаление файлов</button>}
   </section>
   {error&&<p className="notice" role="alert">{error}</p>}
   <div className="expense-dialog-actions"><button type="button" disabled={busy} onClick={requestClose}>Отмена</button><button type="submit" disabled={busy} className="primary">{busy?'Сохранение…':row?'Сохранить изменения':'Добавить расход'}</button></div>
  </form>
 </dialog>
 <dialog className="expense-dialog expense-delete-dialog" ref={confirmModal} aria-labelledby="expense-confirm-title" aria-describedby="expense-confirm-description" onCancel={event=>{event.preventDefault();continueEditing()}}>
  <h2 id="expense-confirm-title">Вы хотите сохранить изменения?</h2>
  <p id="expense-confirm-description">У вас есть несохранённые данные. Сохраните расход или продолжите заполнение, чтобы не потерять введённую информацию.</p>
  <div className="expense-dialog-actions" style={{display:'flex',flexWrap:'wrap'}}>
   <button type="button" className="expense-danger" onClick={discardChanges}>Не сохранять</button>
   <button type="button" ref={continueButton} onClick={continueEditing}>Продолжить заполнение</button>
   <button type="button" className="primary" onClick={saveAndClose}>Сохранить</button>
  </div>
 </dialog>
 </>;
}
function DeleteExpense({row,onDelete,onClose}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function remove(){if(busy)return;setBusy(true);setError('');try{await onDelete(row.id)}catch(error){setError(error.message||'Не удалось удалить расход. Повторите попытку.')}finally{setBusy(false)}}
 const modal=useRef(null),cancelButton=useRef(null);useEffect(()=>{const dialog=modal.current;dialog.showModal();cancelButton.current?.focus();return()=>dialog.close()},[]);
 return <dialog className="expense-dialog expense-delete-dialog" ref={modal} aria-labelledby="expense-delete-title" onCancel={event=>{if(busy)event.preventDefault();else onClose()}}>
  <h2 id="expense-delete-title">Удалить расход?</h2><p>{row.title}</p><strong>{money(row.cents)}</strong>{row.documents?.length>0&&<p>Прикреплённые чеки тоже будут удалены.</p>}
  <p role="alert">{error}</p><div className="expense-dialog-actions"><button disabled={busy} ref={cancelButton} onClick={onClose}>Отмена</button><button disabled={busy} className="expense-danger" onClick={remove}>{busy?'Удаление…':'Удалить расход'}</button></div>
 </dialog>;
}

export default function OperatingExpenses({userId,api}){
 // Retain the original storage key to preserve existing user-entered records.
 const today=moscowToday(),key='isk:operating-expenses-demo:v1:'+userId;
 const [rows,setRows]=useState([]),[storageError,setStorageError]=useState(''),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState(''),[retry,setRetry]=useState(0);
 useEffect(()=>{
  let cancelled=false;setLoading(true);setLoadError('');
  async function load(){
   try{
    let result=await api('/expenses');
    const legacy=readExpenses(key);
    if(legacy.rows.length){
     for(let i=0;i<legacy.rows.length;i+=1000)result=await api('/expenses/import',{rows:legacy.rows.slice(i,i+1000)});
    }
    // Remove only after successful server confirmation; failures keep the backup.
    if(!legacy.warning){try{localStorage.removeItem(key)}catch{}}
    if(!cancelled){setRows(result.items);setStorageError(legacy.warning)}
   }catch(error){if(!cancelled)setLoadError('Не удалось загрузить или перенести расходы: '+error.message+' Записи в браузере сохранены. Повторите попытку.')}
   finally{if(!cancelled)setLoading(false)}
  }
  load();return()=>{cancelled=true};
 },[key,api,retry]);
 const [filters,setFilters]=useState({query:'',from:today.slice(0,7)+'-01',to:today,category:'all',marketplace:'all',scope:'all'});
 const [editor,setEditor]=useState(null),[deleting,setDeleting]=useState(null),[message,setMessage]=useState('');
 const setFilter=(key,value)=>setFilters(current=>({...current,[key]:value}));
 const invalidRange=Boolean(filters.from&&filters.to&&filters.from>filters.to);
 const visible=invalidRange?[]:rows.filter(row=>matchesExpense(row,filters)).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
 const totals=expenseTotals(visible);
 const breakdown=Object.entries(totals.categories).sort((a,b)=>b[1]-a[1]);
 async function save(row,files=[],removed=[]){
  const exists=rows.some(item=>item.id===row.id);
  let saved;
  try{saved=await api(exists?'/expenses/'+encodeURIComponent(row.id):'/expenses',row,exists?'PUT':'POST')}
  catch(error){if(!exists&&error.status===409)saved=await api('/expenses/'+encodeURIComponent(row.id),row,'PUT');else throw error}
  setRows(current=>{
   const old=current.find(item=>item.id===row.id),next={...saved,documents:old?.documents||[]};
   return old?current.map(item=>item.id===row.id?next:item):[next,...current];
  });
  try{
   for(const id of removed){
    await api(receiptUrl(row.id,id).slice(4),{},'DELETE');
    setRows(current=>current.map(item=>item.id===row.id?{...item,documents:(item.documents||[]).filter(doc=>doc.id!==id)}:item));
   }
   for(const file of files){
    const document=await uploadReceipt(row.id,file);
    setRows(current=>current.map(item=>item.id===row.id?{...item,documents:[...(item.documents||[]).filter(doc=>doc.id!==document.id),document]}:item));
   }
  }catch(error){throw new Error('Расход сохранён, но не все изменения чеков применены. '+error.message+' Повторите сохранение: дубликатов не будет.')}
  // Keep the new/edited expense visible even if its date or other fields
  // fall outside the filters that were active before saving.
  const hidden=!matchesExpense(saved,filters);
  if(hidden)resetFilters();
  setEditor(null);
  setMessage((exists?'Изменения сохранены.':'Расход добавлен.')+(hidden?' Фильтры сброшены, чтобы показать сохранённый расход.':''));
 }
 async function remove(id){await api('/expenses/'+encodeURIComponent(id),{},'DELETE');setRows(current=>current.filter(row=>row.id!==id));setDeleting(null);setMessage('Расход удалён.')}
 function resetFilters(){setFilters({query:'',from:'',to:'',category:'all',marketplace:'all',scope:'all'})}
 const actions=row=><div className="expense-row-actions"><button className="expense-icon-button" aria-label={'Редактировать '+row.title} onClick={()=>setEditor({row})}><Pencil size={16}/></button><button className="expense-icon-button expense-delete-button" aria-label={'Удалить '+row.title} onClick={()=>setDeleting(row)}><Trash2 size={16}/></button></div>;
 return <div className="operating-expenses">
  <div className="expense-page-heading"><div><div className="expense-title-row"><h1>Операционные расходы</h1></div><p>Упаковка, контент и другие расходы на работу бизнеса.</p></div><button className="primary" disabled={loading||Boolean(loadError)} onClick={()=>{setEditor({row:null});setMessage('')}}><Plus size={18}/>Добавить расход</button></div>
  <div className="expense-storage-note"><Info size={18}/><span>Расходы сохраняются в ИСК и доступны на других устройствах после входа.</span></div>
  {loading&&<p role="status">Загрузка расходов…</p>}{loadError&&<div className="notice" role="alert">{loadError} <button onClick={()=>setRetry(value=>value+1)}>Повторить</button></div>}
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
    {!visible.length?<div className="expense-empty"><ReceiptText size={32}/><h3>{loading?'Загрузка расходов…':loadError?'Журнал недоступен':rows.length?'Нет расходов по фильтрам':'Расходов пока нет'}</h3><p>{rows.length?'Измените период или условия поиска.':'Добавьте первый расход.'}</p><button disabled={loading||Boolean(loadError)} onClick={rows.length?resetFilters:()=>setEditor({row:null})}>{rows.length?'Показать все расходы':'Добавить расход'}</button></div>:<>
     <div className="expense-desktop-table"><ScrollTable label="Журнал операционных расходов"><table><thead><tr><th>Дата</th><th>Расход</th><th>Маркетплейс</th><th className="expense-amount">Сумма</th><th><span className="expense-sr-only">Действия</span></th></tr></thead><tbody>{visible.map(row=><tr key={row.id}><td className="expense-date-cell"><time dateTime={row.date}>{date(row.date)}</time></td><td><strong className="expense-row-title">{row.title}</strong><span className={categoryClass(row.category)}>{categories[row.category]}</span><small className="expense-target">{row.scope==='business'?'Весь бизнес':scopes[row.scope]+': '+row.target}</small>{row.comment&&<small className="expense-comment">{row.comment}</small>}<ReceiptLinks row={row}/></td><td><Marketplace value={row.marketplace}/></td><td className="expense-amount"><strong>{money(row.cents)}</strong></td><td>{actions(row)}</td></tr>)}</tbody></table></ScrollTable></div>
     <ul className="expense-mobile-list">{visible.map(row=><li key={row.id}><div className="expense-mobile-top"><time dateTime={row.date}>{date(row.date)}</time><Marketplace value={row.marketplace}/></div><strong className="expense-row-title">{row.title}</strong><span className={categoryClass(row.category)}>{categories[row.category]}</span><p className="expense-target">{row.scope==='business'?'Весь бизнес':scopes[row.scope]+': '+row.target}</p>{row.comment&&<p className="expense-comment">{row.comment}</p>}<ReceiptLinks row={row}/><div className="expense-mobile-bottom"><strong>{money(row.cents)}</strong>{actions(row)}</div></li>)}</ul>
    </>}
   </section>
   <aside className="panel expense-breakdown" aria-labelledby="expense-breakdown-title"><div className="expense-panel-heading"><h2 id="expense-breakdown-title">По категориям</h2><ChartNoAxesColumn size={18}/></div>{breakdown.length?breakdown.map(([category,cents])=><div className="expense-breakdown-row" key={category}><div><span>{categories[category]}</span><strong>{money(cents)}</strong></div><div className="expense-bar"><span className={'expense-bar-'+category} style={{width:100*cents/totals.total+'%'}}/></div><small>{new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1}).format(100*cents/totals.total)}% расходов</small></div>):<p className="muted">Нет данных за выбранный период.</p>}<div className="expense-breakdown-total"><span>Итого</span><strong>{money(totals.total)}</strong></div></aside>
  </div>
  {editor&&<ExpenseEditor key={editor.row?.id||'new'} row={editor.row} rows={rows} onSave={save} onClose={()=>setEditor(null)}/>}
  {deleting&&<DeleteExpense row={deleting} onDelete={remove} onClose={()=>setDeleting(null)}/>}
 </div>;
}
