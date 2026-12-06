import {useEffect, useRef, useState} from 'react';

// Import browser values once without replacing anything already saved on VPS.
export function readWbLegacyInputs(accountId) {
 const keys=['isk:wb:costs:','isk:wb:daily-expenses:','isk:wb:usn-rate:'].map(k=>k+accountId);
 const raw=keys.map(key=>{try{return localStorage.getItem(key)}catch{return null}});
 const body={costs:{},expenses:{}};
 const amount=value=>value!==''&&value!=null&&Number.isFinite(Number(value))&&Math.abs(Number(value))<=1e9;
 try{for(const [key,value] of Object.entries(JSON.parse(raw[0])||{}))
  if(/^\d{1,30}\|[^\x00-\x1f|]{0,100}\|[^\x00-\x1f|]{0,100}$/.test(key)&&amount(value)&&Number(value)>=0)body.costs[key]=Number(value);}catch{}
 try{for(const [key,value] of Object.entries(JSON.parse(raw[1])||{}))
  if(/^\d{4}-\d{2}-\d{2}$/.test(key)&&amount(value))body.expenses[key]=Number(value);}catch{}
 if(amount(raw[2])&&Number(raw[2])>=0&&Number(raw[2])<=100)body.tax_rate=Number(raw[2]);
 return {keys,raw,body,exists:Object.keys(body.costs).length>0||Object.keys(body.expenses).length>0||body.tax_rate!=null};
}

export function useWbFinanceInputs(accountId, api) {
 const path='/wb/accounts/'+accountId+'/finance-inputs';
 const [values,setValues]=useState({costs:{},expenses:{},tax_rate:6});
 const [drafts,setDrafts]=useState({});
 const [loaded,setLoaded]=useState(false);
 const [error,setError]=useState('');
 const [pending,setPending]=useState({});
 const inFlight=useRef(new Set());
 const [attempt,setAttempt]=useState(0);
 useEffect(()=>{
  let live=true;
  setLoaded(false);
  (async()=>{
   let result=await api(path);
   const legacy=readWbLegacyInputs(accountId);
   if(legacy.exists){
    result=await api(path+'/import',legacy.body);
    legacy.keys.forEach((key,i)=>{try{if(localStorage.getItem(key)===legacy.raw[i])localStorage.removeItem(key)}catch{}});
   }
   if(live){setValues(result);setLoaded(true);setError('');}
  })().catch(e=>{if(live)setError(e.message)});
  return()=>{live=false};
 },[path,attempt]);
 const get=(kind,key)=>{
  const id=kind+':'+key;
  return id in drafts?drafts[id]:kind==='tax_rate'?values.tax_rate:values[kind][key]??'';
 };
 const edit=(kind,key,value)=>setDrafts(old=>({...old,[kind+':'+key]:value}));
 async function save(kind,key,badInput=false){
  const id=kind+':'+key;
  if(!loaded||inFlight.current.has(id)||!(id in drafts))return;
  const raw=drafts[id];
  const value=raw===''&&kind==='costs'?null:Number(raw);
  if(badInput||(raw===''&&kind==='tax_rate')||(value!==null&&(!Number.isFinite(value)||Math.abs(value)>1e9||kind!=='expenses'&&value<0||kind==='tax_rate'&&value>100))){
   setError('Введите корректную сумму или ставку налога от 0 до 100%.');return;
  }
  const url=kind==='tax_rate'?path+'/tax-rate':path+'/'+kind+'/'+encodeURIComponent(key);
  const body=kind==='costs'?{cost:value}:kind==='expenses'?{amount:value}:{rate:value};
  inFlight.current.add(id);setPending(old=>({...old,[id]:true}));setError('');
  try{
   await api(url,body,'PUT');
   setValues(old=>kind==='tax_rate'?{...old,tax_rate:value}:{...old,[kind]:{...old[kind],[key]:value}});
   setDrafts(old=>{if(old[id]!==raw)return old;const next={...old};delete next[id];return next});
  }catch(e){setError('Не удалось сохранить данные: '+e.message+' Нажмите Enter в поле, чтобы повторить.');}
  finally{inFlight.current.delete(id);setPending(old=>{const next={...old};delete next[id];return next});}
 }
 return {values,loaded,error,pending,get,edit,save,retry:()=>setAttempt(x=>x+1)};
}
