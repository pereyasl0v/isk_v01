import React,{useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {Bell,CalendarDays,ChevronRight,CircleCheck,Clock3,RefreshCw,TrendingDown} from 'lucide-react';
import {num} from './catalog.mjs';
import {todayReport,yesterday} from './today.mjs';
import './today.css';

const money=value=>value==null?'—':num(value/100)+' ₽';
const tone=value=>value<0?'is-loss':'';
const dateText=day=>new Date(day).toLocaleDateString('ru-RU',{timeZone:'UTC',day:'numeric',month:'long',year:'numeric'});

function Brand({market}){
 return <span aria-hidden="true" className={'marketplace-symbol marketplace-symbol-'+market}>
  <span className="marketplace-symbol-text">{market==='wb'?'wb':'oz'}</span>
 </span>;
}

function Summary({report}){
 return <section className="td-summary" aria-label="Прибыль за вчера">
  <div className="td-total">
   <span>Прибыль за вчера</span>
   <strong className={tone(report.profit)}>{money(report.profit)}</strong>
   <small>{report.profit==null?'Нет общего итога':report.partial?'Предварительный итог':'По данным «Оцифровки»'}</small>
  </div>
  <div className="td-accounts">{report.accounts.map(a=>
   <div className="td-account" key={a.market+a.id}>
    <span><Brand market={a.market}/>{a.display}</span>
    {a.reason?<div className="td-pending"><Clock3 size={15}/>{a.reason}</div>:
     <><strong className={tone(a.profit)}>{money(a.profit)}</strong>
      {a.partial&&<small>Предварительно</small>}
      {a.incomplete&&<small>Не все начисления распределены</small>}</>}
   </div>
  )}</div>
 </section>;
}

function Loss({loss}){
 const body=<>
  <span className="td-icon"><TrendingDown size={20}/></span>
  <div className="td-item">
   <strong>{loss.name}</strong>
   <div><span className={'td-market '+loss.market}>{loss.display}</span>
    <span>{num(loss.units)} шт.</span><span>{money(loss.perUnit)} / шт.</span>
   </div>
  </div>
  <strong className="is-loss">{money(loss.profit)}</strong>
  {loss.url&&<ChevronRight className="td-arrow" size={17} aria-hidden="true"/>}
 </>;
 return loss.url?<Link className="td-row" to={loss.url} state={{fromToday:true}}>{body}</Link>:<div className="td-row">{body}</div>;
}

function Notifications({report}){
 const {losses,complete}=report;
 const [limit,show]=useState(15);
 return <section className="td-notifications" aria-labelledby="td-title">
  <div className="td-title"><Bell size={18}/><h2 id="td-title">Уведомления</h2>
   {losses.length>0&&<b>{losses.length}</b>}
  </div>
  {!complete&&<p className="td-wait" role="status">Проверены не все продажи. Список обновится после получения полных данных.</p>}
  {losses.length>0?<>
   <div className="td-labels"><span>Продажи в убыток</span><span>Убыток за вчера</span></div>
   {losses.slice(0,limit).map(loss=><Loss key={loss.market+':'+loss.account+':'+loss.code} loss={loss}/>)}
   {losses.length>limit&&<button className="td-more" onClick={()=>show(n=>n+15)}>Показать ещё</button>}
   {losses.some(l=>l.shared)&&<small>Убыток включает долю общих начислений площадки.</small>}
  </>:complete&&<div className="td-clear"><CircleCheck size={19}/>За вчера убыточных продаж нет</div>}
 </section>;
}

export default function Today({api,refreshing}){
 const [state,set]=useState({}),[attempt,retry]=useState(0);
 const lastRefresh=useRef(refreshing);
 useEffect(()=>{
  if(lastRefresh.current&&!refreshing)retry(n=>n+1);
  lastRefresh.current=refreshing;
 },[refreshing]);
 useEffect(()=>{
  let active=true,timer;
  const day=yesterday();
  const reload=()=>retry(n=>n+1);
  const checkDate=()=>{if(!document.hidden&&day!==yesterday())reload()};
  const watch=setInterval(checkDate,30000);
  document.addEventListener('visibilitychange',checkDate);
  set(old=>({day,busy:true,report:old.day===day?old.report:null}));
  todayReport(api,day).then(report=>{
   if(!active)return;
   set({day,report});
   if(report.accounts.length&&!report.complete)timer=setTimeout(reload,300000);
  }).catch(e=>{if(active)set({day,error:e.message||'Не удалось получить сводку.'})});
  return ()=>{active=false;clearInterval(watch);clearTimeout(timer);document.removeEventListener('visibilitychange',checkDate)};
 },[api,attempt]);
 const {report,day,busy,error}=state;
 return <div className="today-page">
  <div className="td-head"><h1>Сегодня</h1>
   <span><CalendarDays size={15}/>Вчера, {dateText(day||yesterday())}</span>
   <button type="button" aria-label="Обновить сводку" title="Обновить сводку" disabled={busy} onClick={()=>retry(n=>n+1)}><RefreshCw size={15}/></button>
  </div>
  {error?<div className="notice" role="alert">{error}<button onClick={()=>retry(n=>n+1)}>Повторить</button></div>:
   !report?<p role="status">Считаем прибыль за вчера…</p>:
   !report.accounts.length?<div className="panel">Для сводки подключите маркетплейс в разделе <Link to="/connection">«Мои кабинеты»</Link>.</div>:
   <><Summary report={report}/><Notifications key={day} report={report}/></>}
 </div>;
}
