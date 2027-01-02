import React,{useEffect,useState} from 'react';
import {displayDate} from './market/receipt.mjs';
import './firstSale.css';

export default function FirstSale({api,account}){
 const path='/accounts/'+account.marketplace+'/'+encodeURIComponent(account.id)+'/first-sale';
 const [data,setData]=useState(null),[draft,setDraft]=useState('');
 const [edit,setEdit]=useState(false),[saving,setSaving]=useState(false);
 const [error,setError]=useState(''),[retry,setRetry]=useState(0);
 useEffect(()=>{
  let active=true;
  setError('');
  api(path).then(value=>{if(active)setData(value)}).catch(e=>{if(active)setError(e.message)});
  return ()=>{active=false};
 },[api,path,retry]);
 function begin(){
  setDraft(data.confirmed||data.suggested||'');
  setEdit(true);
  setError('');
 }
 async function save(day){
  setSaving(true);setError('');
  try{
   setData(await api(path,{day},'PUT'));
   setEdit(false);
  }catch(e){setError(e.message)}
  finally{setSaving(false)}
 }
 const conflict=data?.confirmed&&data.suggested&&data.confirmed>data.suggested;
 return <div className="first-sale">
  <span>Дата первой продажи</span>
  {!data&&!error&&<span role="status">Ищем в истории…</span>}
  {data&&!edit&&<>
   <b>{data.confirmed?displayDate(data.confirmed):data.suggested?displayDate(data.suggested)+' · по истории':'Не найдена'}</b>
   {!data.confirmed&&data.suggested&&<button type="button" disabled={saving} onClick={()=>save(data.suggested)}>Подтвердить</button>}
   <button type="button" disabled={saving} onClick={begin}>{data.confirmed||data.suggested?'Изменить':'Указать'}</button>
  </>}
  {data&&edit&&<>
   <input type="date" aria-label="Дата первой продажи" value={draft} max={data.suggested||data.today}
    disabled={saving} onChange={e=>{setDraft(e.target.value);setError('')}}/>
   <button type="button" disabled={saving||!draft} onClick={()=>save(draft)}>Сохранить</button>
   <button type="button" disabled={saving} onClick={()=>{setEdit(false);setError('')}}>Отмена</button>
   {data.confirmed&&<button type="button" disabled={saving} onClick={()=>save(null)}>Сбросить</button>}
  </>}
  {(conflict||edit)&&data.suggested&&<small>Первая продажа в истории — {displayDate(data.suggested)}</small>}
  {error&&<span role="alert">{error}</span>}
  {error&&!data&&<button type="button" onClick={()=>setRetry(n=>n+1)}>Повторить</button>}
 </div>;
}
