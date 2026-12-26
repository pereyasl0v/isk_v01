import React,{useEffect,useMemo,useRef,useState} from 'react';
import {ArrowDown,ArrowUp,ExternalLink,Link2,Search,Unlink,X} from 'lucide-react';
import ProductDetails from './ProductDetails';
import {closedRange,found,groups,marketNames,match,metrics,num,productLink,shortDate} from './catalog.mjs';
import './catalog.css';

function Badge({market}){
 return <span className={'cat-market '+market}>{marketNames[market]}</span>;
}

function Chart({days,values}){
 const [index,setIndex]=useState(null);
 const lines=Object.entries(values.channels).map(([m,v])=>[marketNames[m],v.points,m==='wb'?'#9c40b2':'#2866d7']);
 if(lines.length>1)lines.push(['Всего',values.sales,'#176047']);
 const numbers=lines.flatMap(([,points])=>points.filter(n=>n!=null));
 if(!numbers.length)return <p>Нет данных о продажах за эти даты.</p>;
 const low=Math.min(0,...numbers),high=Math.max(1,...numbers);
 const x=i=>days.length===1?334:38+592*i/(days.length-1);
 const y=n=>168-146*(n-low)/(high-low);
 const cursor=index??days.length-1;
 function move(e){
  const box=e.currentTarget.getBoundingClientRect();
  setIndex(Math.max(0,Math.min(days.length-1,Math.round(((e.clientX-box.left)*660/box.width-38)*(days.length-1)/592))));
 }
 return <div className="cat-chart">
  <div className="cat-flex"><strong>Продажи по дням, шт.</strong><span>{shortDate(days[cursor])}</span>
   {lines.map(([label,points,color])=><b key={label} style={{color}}>{label} {num(points[cursor])}</b>)}
  </div>
  <svg viewBox="0 0 660 200" role="img" aria-label="Продажи за вычетом возвратов" onPointerDown={move} onPointerMove={move}>
   {[...new Set([high,Math.round((high+low)/2),0,low])].map(v=><g key={v}>
    <path d={'M38 '+y(v)+' H630'} stroke="#dfe8e4"/><text x="30" y={y(v)+4} textAnchor="end">{v}</text>
   </g>)}
   {days.map((day,i)=>i%Math.ceil(days.length/6)===0&&<text key={day} x={x(i)} y="191" textAnchor="middle">{shortDate(day)}</text>)}
   <path d={'M'+x(cursor)+' 16 V168'} stroke="#95aaa0" strokeDasharray="4 4"/>
   {lines.map(([label,points,color])=><g key={label} fill={color}>
    <path d={points.map((v,i)=>v==null?'':(points[i-1]==null?'M':'L')+x(i)+' '+y(v)).join(' ')}
      stroke={color} fill="none" strokeWidth="2.4" strokeLinejoin="round"/>
    {points.map((v,i)=>v!=null&&(i===cursor||days.length<=31||(points[i-1]==null&&points[i+1]==null))&&
     <circle key={i} cx={x(i)} cy={y(v)} r={i===cursor?4.6:2.6}/>)}
   </g>)}
  </svg>
  <input type="range" min="0" max={days.length-1} value={cursor} aria-label="День на графике" onChange={e=>setIndex(+e.target.value)}/>
 </div>;
}

function Stats({cards,days}){
 const values=metrics(cards);
 const {sold,ordered,stock,cover}=values;
 return <>
  <div className="cat-stats">
   {[['Продано в сутки',sold.rate],['Продано, шт.',sold.total],['Заказано в сутки',ordered.rate],
     ['Заказано, шт.',ordered.total],['На складах МП',stock],['Запас, дней',cover]].map(([label,value])=>
    <div key={label}><small>{label}</small><strong>{num(value)}</strong></div>)}
  </div>
  <p className="cat-note">Дней с данными о продажах — {sold.count} из {days.length}, о заказах — {ordered.count} из {days.length}.</p>
  <Chart values={values} days={days}/>
 </>;
}

function Listing({card,account,detach,disabled}){
 const href=productLink(card);
 const info=metrics([card]);
 return <section className="cat-listing">
  <div className="cat-flex"><Badge market={card.market}/><span>Кабинет {account.label}</span>
   {href&&<a target="_blank" rel="noopener noreferrer" href={href}>{card.id} <ExternalLink size={13}/></a>}
   {!href&&<span>{card.id}</span>}
   {detach&&<button type="button" disabled={disabled} onClick={detach}><Unlink size={14}/>Отвязать</button>}
  </div>
  <strong>{card.name}</strong>
  <small>{[card.offer_id,card.sku&&'SKU '+card.sku,...(card.barcodes||[])].filter(Boolean).join(' · ')}</small>
  <div className="cat-stats">
   {[['Продано',info.sold.total],['В сутки',info.rate],['Склад МП',info.stock],['Запас, дней',info.cover],
     ['Склад FBS',card.seller],...(card.market==='ozon'?[['В пути на FBO',card.transit]]:[])].map(([label,v])=>
     <div key={label}><small>{label}</small><b>{num(v)}</b></div>)}
  </div>
  <small>Продажи за {info.sold.count} из {card.sales.length} дн. · Остатки {account.updated?new Date(account.updated).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК':'не загружены'}</small>
 </section>;
}

function ProductDialog({item,all,accounts,days,close,save,initialTab}){
 const ref=useRef(null);
 const [tab,setTab]=useState(initialTab);
 const [title,setTitle]=useState(item.name.slice(0,240));
 const [query,setQuery]=useState('');
 const [targets,setTargets]=useState([]);
 const [source,setSource]=useState(item.cards[0].key);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const unsaved=useRef(false);
 function leave(){return !busy&&(!unsaved.current||window.confirm('Закрыть без сохранения изменений заметки?'))}
 function dismiss(){if(leave())close()}
 const card=item.cards.find(c=>c.key===source)||item.cards[0];
 const choices=useMemo(()=>all.filter(g=>g.id!==item.id).map(g=>({...g,score:match(item,g)}))
  .sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name,'ru')),[all,item]);
 useEffect(()=>{
  const node=ref.current;
  node.showModal();
  return ()=>node.close();
 },[]);
 async function commit(action,key=item.cards[0].key){
  if(busy)return;
  setBusy(true);setError('');
  try{await save({action,key,name:title,targets:action==='merge'?targets:[]})}
  catch(e){setError(e.message);setBusy(false)}
 }
 return <dialog ref={ref} className="cat-dialog product-modal" aria-labelledby="cat-title"
  onCancel={e=>{e.preventDefault();dismiss()}} onClick={e=>{if(e.target===ref.current)dismiss()}}>
  <div className="cat-body">
   <div className="product-modal-heading">
    <div><small>{shortDate(days[0])} — {shortDate(days.at(-1))} · Карточек {item.cards.length}</small><h2 id="cat-title">{item.name}</h2></div>
    <button className="product-modal-close" disabled={busy} onClick={dismiss} aria-label="Закрыть"><X size={19}/></button>
   </div>
   <div className="cat-tabs">{['Обзор','Маркетплейсы','Документы и заметки'].map(t=>
    <button key={t} aria-pressed={tab===t} onClick={()=>{if(t!==tab&&leave()){unsaved.current=false;setTab(t)}}}>{t}</button>)}</div>
   {tab==='Обзор'&&<>
    <Stats cards={item.cards} days={days}/>
    <button className="cat-action" onClick={()=>setTab('Маркетплейсы')}><Link2 size={16}/>Связать карточки или изменить название</button>
   </>}
   {tab==='Маркетплейсы'&&<>
    <label className="cat-field">Название в ИСК<input value={title} maxLength={240} onChange={e=>setTitle(e.target.value)}/></label>
    {item.cards.map(c=><Listing key={c.key} card={c} account={accounts.get(c.account)} disabled={busy}
     detach={item.cards.length>1?()=>{if(window.confirm('Отделить «'+c.name+'» в самостоятельный товар? Файлы и заметки сохранятся.'))commit('detach',c.key)}:null}/>)}
    {choices.length>0&&<>
     <h3>Добавить карточки</h3>
     <input type="search" aria-label="Поиск карточек" placeholder="Название, артикул, SKU или штрихкод" value={query} onChange={e=>setQuery(e.target.value)}/>
     <div className="cat-options">
      {choices.filter(g=>found(g,query)).map(g=>{
       const key=g.cards[0].key;
       return <label key={key}><input type="checkbox" checked={targets.includes(key)} onChange={e=>setTargets(
        e.target.checked?[...targets,key]:targets.filter(k=>k!==key))}/>
        <span><b>{g.name}</b>
         {g.cards.map(c=><small key={c.key}>{marketNames[c.market]} · {accounts.get(c.account).label} · {c.id} · {c.offer_id}</small>)}
         {g.score>0&&<em>{['','Похожее название','Совпадает артикул продавца','Совпадает штрихкод'][g.score]}</em>}
        </span>
       </label>;
      })}
     </div>
    </>}
    <div className="cat-footer">
     <button className="primary" disabled={busy||!title.trim()||(!targets.length&&item.cards[0].title===title.trim())}
       onClick={()=>commit(targets.length?'merge':'rename')}>{targets.length?'Объединить · '+(item.cards.length+choices.filter(g=>targets.includes(g.cards[0].key)).reduce((n,g)=>n+g.cards.length,0)):item.name===title.trim()?'Оставить отдельным товаром':'Сохранить название'}</button>
    </div>
   </>}
   {tab==='Документы и заметки'&&<>
    <label className="cat-field">Карточка для хранения<select value={card.key} onChange={e=>{if(leave()){unsaved.current=false;setSource(e.target.value)}}}>
     {item.cards.map(c=><option key={c.key} value={c.key}>{marketNames[c.market]} · {accounts.get(c.account).label} · {c.name} · {c.id}</option>)}
    </select></label>
    <ProductDetails key={card.key} embedded unsaved={unsaved} product={card} marketplace={card.market}/>
   </>}
   {error&&<p role="alert" className="notice">{error}</p>}
  </div>
 </dialog>;
}

const columns=[['name','Товар'],['ozon','Ozon / сут.'],['wb','WB / сут.'],['rate','Всего / сут.'],['stock','Остаток МП'],['cover','Запас, дн.']];
export default function Catalog({api,updated,refreshing}){
 const [range,setRange]=useState(()=>closedRange(14));
 const [period,setPeriod]=useState(14);
 const [draft,setDraft]=useState(range);
 const [query,setQuery]=useState(''),[market,setMarket]=useState('');
 const [data,setData]=useState(null),[error,setError]=useState('');
 const [sort,setSort]=useState({key:'name',direction:1});
 const [selected,select]=useState(null);
 const [initialTab,setInitialTab]=useState('Обзор');
 function open(id,tab='Обзор'){setInitialTab(tab);select(id)}
 const [reload,setReload]=useState(0),[loading,setLoading]=useState(true);
 const [page,setPage]=useState(0);
 useEffect(()=>{
  let active=true;
  setLoading(true);setError('');
  const timer=setTimeout(()=>api('/catalog?date_from='+range.from+'&date_to='+range.to)
   .then(value=>{if(active)setData(value)})
   .catch(e=>{if(active)setError(e.message)})
   .finally(()=>{if(active)setLoading(false)}),120);
  return ()=>{active=false;clearTimeout(timer)};
 },[range,api,updated,refreshing,reload]);
 const all=useMemo(()=>groups(data?.cards||[]),[data]);
 const accounts=useMemo(()=>new Map(data?.accounts.map(a=>[a.id,a])),[data]);
 const rows=useMemo(()=>all.filter(g=>found(g,query)).map(g=>{
  const cards=g.cards.filter(c=>!market||c.market===market);
  return cards.length?{...g,...metrics(cards)}:null;
 }).filter(Boolean).sort((a,b)=>{
  const x=a[sort.key],y=b[sort.key];
  if(x==null||y==null)return Number(x==null)-Number(y==null);
  return sort.direction*(typeof x==='string'?x.localeCompare(y,'ru'):x-y);
 }),[all,query,market,sort]);
 const current=Math.min(page,Math.max(0,Math.ceil(rows.length/40)-1));
 const item=all.find(g=>g.id===selected);
 function apply(next){setData(null);setRange(next);setPage(0)}
 async function save(change){
  await api('/catalog',{...change,revision:data.revision});
  select(null);setReload(n=>n+1);setPage(0);setQuery('');
 }
 return <section className="panel cat">
  <div className="panel-title"><h3>Товары</h3><span className="badge">{rows.length} из {all.length} · Карточек {data?.cards.length||0}</span></div>
  <div className="cat-flex cat-tools">
   <label className="cat-search"><Search size={16}/><input aria-label="Поиск товаров" type="search" value={query} placeholder="Название, артикул, SKU, штрихкод" onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
   <select aria-label="Маркетплейс" value={market} onChange={e=>{setMarket(e.target.value);setPage(0)}}>
    <option value="">Все площадки</option><option value="ozon">Ozon</option><option value="wb">Wildberries</option>
   </select>
   <div className="cat-tabs">{[7,14,30,90,0].map(n=><button key={n} aria-pressed={period===n} onClick={()=>{
    setPeriod(n);if(n){const next=closedRange(n);setDraft(next);apply(next)}
   }}>{n?n+' дн.':'Свой период'}</button>)}</div>
  </div>
  {!period&&<form className="cat-flex cat-range" onSubmit={e=>{e.preventDefault();apply({...draft})}}>
   <input aria-label="Начало" type="date" required max={draft.to} value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/>
   <input aria-label="Окончание" type="date" required min={draft.from} max={closedRange(1).to} value={draft.to} onChange={e=>setDraft({...draft,to:e.target.value})}/>
   <button className="primary">Показать</button>
  </form>}
  {loading&&<p role="status" className="cat-note">Загружаем каталог…</p>}
  {error&&<div role="alert" className="notice">{error}<button onClick={()=>setReload(n=>n+1)}>Повторить</button></div>}
  {data&&<>
   <div className="cat-note">{range.from.split('-').reverse().join('.')} — {range.to.split('-').reverse().join('.')} · Продажи за вычетом возвратов, шт. · Остатки FBO и FBW</div>
   {data.accounts.filter(a=>!a.updated||a.warning).map(a=><p className="notice" key={a.id}>{marketNames[a.market]} · {a.label} — {a.warning||'остатки ещё не загружены'}</p>)}
   {rows.length?<div className="cat-grid"><table aria-label="Общий каталог товаров">
    <thead><tr>{columns.map(([key,label])=><th key={key} aria-sort={sort.key===key?(sort.direction===1?'ascending':'descending'):'none'}>
     <button onClick={()=>{setSort({key,direction:sort.key===key?-sort.direction:key==='name'?1:-1});setPage(0)}}>
      {label}{sort.key===key&&(sort.direction===1?<ArrowUp size={13}/>:<ArrowDown size={13}/>)}
     </button>
    </th>)}</tr></thead>
    <tbody>{rows.slice(current*40,current*40+40).map(g=><tr key={g.id} onClick={()=>open(g.id)}>
     <td><button className="cat-name" onClick={()=>open(g.id)}>{g.name}</button>
      <div className="cat-flex">{[...new Set(g.cards.map(c=>c.market))].map(m=><Badge key={m} market={m}/>)}
       <button className="cat-link" onClick={e=>{e.stopPropagation();open(g.id,'Маркетплейсы')}}>
        <Link2 size={13}/>{g.cards.length>1?g.cards.length+' карт.':g.cards[0].title?'Связать':'Без связи · связать'}
       </button>
       {g.sold.count<data.days.length&&<small className="cat-partial">{g.sold.count} из {data.days.length} дн.</small>}
      </div>
     </td>
     <td>{num(g.ozon)}</td><td>{num(g.wb)}</td><td><strong>{num(g.rate)}</strong></td><td>{num(g.stock)}</td>
     <td><span className={g.cover==null?'':g.cover<=14?'cat-low':g.cover<=21?'cat-mid':''}>{num(g.cover)}</span></td>
    </tr>)}</tbody>
   </table></div>:<p className="cat-note">{all.length?'Ничего не найдено. Измените поиск или фильтр.':'Нет карточек. Подключите кабинет и обновите данные.'}</p>}
   {rows.length>40&&<div className="cat-flex cat-range"><button disabled={!current} onClick={()=>setPage(current-1)}>Назад</button>
     {current+1} / {Math.ceil(rows.length/40)}<button disabled={(current+1)*40>=rows.length} onClick={()=>setPage(current+1)}>Далее</button></div>}
   {rows.some(r=>r.sold.count<data.days.length)&&<p className="cat-note">При пропусках среднее учитывает только дни с данными по всем выбранным карточкам товара. Прочерк означает, что показатель недоступен.</p>}
   {market!=='ozon'&&data.accounts.some(a=>a.provisional.length>0)&&<p className="cat-note">Для части дней WB использована оперативная статистика до публикации подробного отчёта.</p>}
   {item&&<ProductDialog initialTab={initialTab} key={item.id} item={item} all={all} accounts={accounts} days={data.days} close={()=>select(null)} save={save}/>}
  </>}
 </section>;
}
