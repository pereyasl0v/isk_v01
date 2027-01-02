import React,{useEffect,useMemo,useState} from 'react';
import {financeHistory,priceReport} from './fifo-finance.mjs';
import {num} from './catalog.mjs';
import {displayDate} from './market/receipt.mjs';
import './fifo.css';

async function request(path,options={}){
 const res=await fetch('/api'+path,{credentials:'same-origin',...options});
 const body=await res.json();
 if(!res.ok)throw Error(typeof body.detail==='string'?body.detail:'Не удалось получить данные FIFO.');
 return body;
}

function Corrections({path,rules,save,market,from,to,products}){
 const [code,select]=useState(''),[error,fail]=useState(''),[busy,wait]=useState(false);
 const names=new Map(products.map(p=>[String(market==='wb'?p.nmId:p.sku),p.articleName||p.article||p.name]));
 async function change(url,method,body){
  wait(true);fail('');
  try{
   save(await request(url,{method,headers:{'Content-Type':'application/json','X-Local-App':'fbo'},body:JSON.stringify(body)}));
   select('');
  }catch(e){fail(e.message)}
  finally{wait(false)}
 }
 function submit(e){
  e.preventDefault();
  const values=new FormData(e.currentTarget);
  change(path,'POST',{code,start:values.get('start'),end:values.get('end'),cents:Math.round(Number(values.get('price'))*100)});
 }
 return <details className="fifo-edit">
  <summary>Корректировки себестоимости{rules.length?' · '+rules.length:''}</summary>
  {rules.map(r=><div key={r.id}>
   <span>{names.get(r.code)||r.code} · {displayDate(r.start)} — {displayDate(r.end)}</span>
   <b>{num(r.cents/100)} ₽/шт.</b>
   <button type="button" disabled={busy} onClick={()=>change(path+'/'+r.id,'DELETE')}>Вернуть FIFO</button>
  </div>)}
  <label>Товар<select value={code} disabled={busy} onChange={e=>{select(e.target.value);fail('')}}>
   <option value="">Выберите товар</option>
   {[...names].map(([key,title])=><option key={key} value={key}>{title} · {key}</option>)}
  </select></label>
  {code&&<form key={code} onSubmit={submit}>
   <label>С<input name="start" type="date" min={from} max={to} defaultValue={from} required/></label>
   <label>По<input name="end" type="date" min={from} max={to} defaultValue={to} required/></label>
   <label>₽ за штуку{market==='ozon'?' без ФФ':''}<input name="price" type="number" step="0.01" min="0" max="1000000000" required/></label>
   <button className="primary" disabled={busy}>Сохранить</button>
  </form>}
  {error&&<p role="alert">{error}</p>}
 </details>;
}

export function useFifoMode(account,market,report,previous,costs,ready=true){
 const [state,set]=useState({}),[attempt,retry]=useState(0);
 const end=market==='wb'?report?.end:report?.effective_to||report?.to;
 const from=market==='wb'?report?.start:report?.since;
 const path='/accounts/'+market+'/'+encodeURIComponent(account)+'/fifo-overrides';
 useEffect(()=>{
  if(!end||!account)return;
  const controller=new AbortController();
  set({});
  const get=url=>request(url,{signal:controller.signal});
  Promise.all([financeHistory(get,account,market,end),get(path)])
   .then(([index,rules])=>{if(!controller.signal.aborted)set({index,rules,report,account})})
   .catch(e=>{if(!controller.signal.aborted)set({error:e.message,report,account})});
  return ()=>controller.abort();
 },[account,market,end,report,path,attempt]);
 const active=report===state.report&&account===state.account;
 const index=active&&ready?state.index:null;
 const current=useMemo(()=>priceReport(index,market,report,costs,state.rules),[index,market,report,costs,state.rules]);
 const prior=useMemo(()=>priceReport(index,market,previous,costs,state.rules),[index,market,previous,costs,state.rules]);
 const error=active&&state.error||current?.error;
 const message=error||(!ready?'':!current?'Расчёт FIFO…':current.partial||prior?.partial?
  'FIFO предварительно · неполная или оперативная история':prior?.error?'Сравнение FIFO недоступно':'');
 const control=message?<div className="fifo-status" role="status">{message}
  {state.error&&<button type="button" onClick={()=>retry(n=>n+1)}>Повторить</button>}</div>:null;
 const editor=products=>active&&state.rules?<Corrections key={path+from+end} path={path} market={market}
  products={products} rules={state.rules} from={from} to={end}
  save={rules=>set(old=>old.account===account?{...old,rules}:old)}/>:null;
 return {control,editor,current,prior,cogs:current?.total??null,previousCogs:prior?.total??null,
  label:current?.adjusted?.size?'FIFO с корректировками':'FIFO по датам'};
}
