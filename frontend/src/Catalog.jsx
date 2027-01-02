import WbStockHistory from './WbStockHistory';
import ProductFinance from './ProductFinance';
import Fifo from './Fifo';
import React,{useEffect,useMemo,useRef,useState} from 'react';
import {ArrowDown,ArrowUp,ChevronDown,Pencil,ExternalLink,Link2,Search,Unlink,X} from 'lucide-react';
import {Link,useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import {displayDate} from './market/receipt.mjs';
import ProductDetails from './ProductDetails';
import {accountNames,closedRange,found,groups,marketNames,linked,linkChoices,metrics,num,productLink,shortDate} from './catalog.mjs';
import './catalog.css';

function Badge({market}){
 return <span className={'cat-market '+market}>{marketNames[market]}</span>;
}

function Chart({days,values}){
 const [index,setIndex]=useState(null);
 const lines=Object.entries(values.channels).map(([m,v])=>[marketNames[m],v.points,m==='wb'?'#9c40b2':'#2866d7']);
 if(lines.length>1)lines.push(['Всего',values.points,'#176047']);
 const numbers=lines.flatMap(([,points])=>points.filter(n=>n!=null));
 if(!numbers.length)return <p>Нет данных за эти даты.</p>;
 const low=Math.min(0,...numbers),high=Math.max(1,...numbers);
 const x=i=>days.length===1?334:38+592*i/(days.length-1);
 const y=n=>168-146*(n-low)/(high-low);
 const cursor=index??days.length-1;
 function move(e){
  const box=e.currentTarget.getBoundingClientRect();
  setIndex(Math.max(0,Math.min(days.length-1,Math.round(((e.clientX-box.left)*660/box.width-38)*(days.length-1)/592))));
 }
 return <div className="cat-chart">
  <div className="cat-flex"><strong>{modes[values.mode]} по дням, шт.</strong><span>{shortDate(days[cursor])}</span>
   {lines.map(([label,points,color])=><b key={label} style={{color}}>{label} {num(points[cursor])}</b>)}
  </div>
  <svg viewBox="0 0 660 200" role="img" aria-label={modes[values.mode]+' по дням'} onPointerDown={move} onPointerMove={move}>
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

const modes={orders:'Заказы',sales:'Продажи'};
const basis=mode=>mode==='orders'?'по заказам':'по продажам';
function ModeSwitch({mode,setMode}){
 return <div className="cat-switch" role="group" aria-label="Расчёт запаса">
  {Object.entries(modes).map(([key,label])=><button type="button" key={key}
    aria-pressed={mode===key} onClick={()=>setMode(key)}>{label}</button>)}
 </div>;
}

const dayRules=new Intl.PluralRules('ru');
function Coverage({info}){
 const n=info.cover;
 const unit=n==null?'':dayRules.select(n);
 const suffix=unit==='one'?'день':unit==='few'?'дня':'дней';
 return <div className={'cat-cover '+(n==null?'unknown':n<=14?'low':n<=21?'medium':'good')}>
  <div><small>Запас {basis(info.mode)}</small>
   <strong>{num(n)}{n!=null&&<span> {suffix}</span>}</strong>
  </div>
  <div className="cat-onhand"><small>Доступно на МП</small><strong>{num(info.stock)}{info.stock!=null&&<span> шт.</span>}</strong></div>
 </div>;
}

function SalesCoverage({channels,days}){
 const partial=Object.entries(channels)
  .filter(([,data])=>data.count<days)
  .map(([market,data])=>marketNames[market]+' '+data.count+' из '+days+' дн.');
 return partial.length?<small className="cat-partial" title="Продажи по доступным отчётам каждой площадки">{partial.join(' · ')}</small>:null;
}

function Flow({info}){
 return <div className="cat-flow">
  <div className="cat-flow-head"><span/><span>Всего, шт.</span><span>Шт./сут.</span></div>
  {Object.entries(modes).map(([key,label])=>{
   const value=key==='orders'?info.ordered:info.sold;
   return <div className={info.mode===key?'current':''} key={key}>
    <span>{label}{key==='sales'&&info.mode==='sales'&&Object.keys(info.channels).length>1
      ?<SalesCoverage channels={info.channels} days={info.points.length}/>
      :value.count<info.points.length&&<small>{value.count} из {info.points.length} дн.</small>}</span>
    <span>{num(value.total)}</span><b>{num(value.rate)}</b>
   </div>;
  })}
 </div>;
}

function Stats({cards,days,mode}){
 const values=metrics(cards,mode);
 return <>
  <div className="cat-summary"><Coverage info={values}/><Flow info={values}/></div>
  <Chart values={values} days={days}/>
 </>;
}

function Movement({card,wb}){
 const parts=[
  ['К покупателям',card.toBuyer],
  ['Возвращается на склад',card.fromBuyer],
  [wb?'На приёмке WB':'В пути на FBO',card.transit],
 ];
 const counts=[card.stock,...parts.map(([,n])=>n)];
 const total=counts.every(Number.isFinite)?counts.reduce((a,b)=>a+b,0):null;
 return <section className="cat-movement" aria-label="Движение на маркетплейсе">
  <div><b>{wb?'Отчёт складов WB':'FBO · Движение'}</b><span>Шт.</span></div>
  {parts.map(([label,count])=><div key={label}><span>{label}</span>
   <strong title={count==null?'Нет данных от площадки':undefined}>{num(count)}</strong></div>)}
  <div className="cat-in-circulation"><b>{wb?'По складскому отчёту и приёмке':'Всего в обороте МП'}</b><strong>{num(total)}</strong></div>
 </section>;
}

function FbsOrders({counts}){
 const total=counts?Object.values(counts).reduce((a,b)=>a+b,0):null;
 const labels={accepted:'Принято WB',pickup:'В пункте выдачи',pending:'Ожидают приёмки WB',unknown:'Без уточнения статуса'};
 return <section className="cat-movement cat-fbs" aria-label="Активные заказы FBS">
  <div><b>FBS · Активные заказы</b><strong>{num(total)}{total!=null?' шт.':''}</strong></div>
  {counts&&Object.entries(labels).filter(([key])=>counts[key]>0).map(([key,label])=>
   <div key={key}><span>{label}</span><strong>{num(counts[key])}</strong></div>)}
  <small>Созданы за 30 дней, включая сегодня</small>
 </section>;
}

function Listing({card,account,detach,disabled,mode}){
 const href=productLink(card);
 const info=metrics([card],mode);
 const wb=card.market==='wb';
 const details=[
  ['Название на площадке',card.name],
  ['Артикул продавца',card.offer_id],
  [wb?'Артикул WB':'Код Ozon',card.id],
  ['SKU',card.sku],['Штрихкоды',card.barcodes?.join(', ')],
  ['На складе продавца (FBS)',card.seller!=null?num(card.seller)+' шт.':'—'],
  ['Остатки обновлены',account.updated?new Date(account.updated).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})+' МСК':'—'],
 ];
 return <section className={'cat-listing '+card.market}>
  <header>
   <span className="cat-logo" aria-hidden="true">{wb?'WB':'oz'}</span>
   <h3>{account.display}</h3>
   {href&&<a target="_blank" rel="noopener noreferrer" href={href} aria-label={'Открыть товар на '+account.display} title="Открыть товар"><ExternalLink size={16}/></a>}
  </header>
  <Coverage info={info}/>
  <Flow info={info}/>
  <Movement card={card} wb={wb}/>
  {wb&&<FbsOrders counts={card.fbsActive}/>}
  <details>
   <summary><ChevronDown size={15}/> Подробнее</summary>
   <dl>{details.filter(([,v])=>v).map(([label,v])=><div key={label}><dt>{label}</dt><dd>{v}</dd></div>)}</dl>
  </details>
  {detach&&<button className="cat-detach" type="button" disabled={disabled} onClick={detach}><Unlink size={14}/>Отвязать</button>}
 </section>;
}

function Purchases({api,id}){
 const [rows,setRows]=useState(null),[error,setError]=useState('');
 useEffect(()=>{
  let active=true;
  api('/catalog/purchases/'+encodeURIComponent(id))
   .then(data=>{if(active)setRows(data.items)})
   .catch(e=>{if(active)setError(e.message)});
  return ()=>{active=false};
 },[api,id]);
 if(error)return <p role="alert">{error}</p>;
 if(!rows)return <p role="status">Загружаем поставки…</p>;
 if(!rows.length)return <p className="cat-note">Нет сохранённых поставок</p>;
 return <div className="cat-purchases">{rows.map(row=>{
  const actual=row.actual;
  const cost=actual?actual.costPerUnit:row.cost;
  const details=actual?[
   displayDate(row.receivedOn),
   actual.difference!==0&&('Расхождение '+(actual.difference>0?'+':'')+num(actual.difference)),
   actual.defective>0&&('Брак '+num(actual.defective))
  ].filter(Boolean).join(' · '):'В пути';
  return <Link key={row.id+':'+row.line} to={'/purchase-shipments/'+encodeURIComponent(row.id)}>
   <span><b>{row.name}</b><small>{details}</small></span>
   <span>{num(actual?actual.good:row.quantity)} шт.<small>{actual?'Годных':'Заказано'}</small></span>
   <b>{cost==null?'—':num(cost)+' ₽/шт.'}</b>
  </Link>;
 })}</div>;
}

function ProductDialog({item,all,accounts,days,close,save,initialTab,mode,setMode,api}){
 const ref=useRef(null);
 const [tab,setTab]=useState(initialTab);
 const [editing,setEditing]=useState(false);
 const [title,setTitle]=useState(item.name.slice(0,300));
 const [query,setQuery]=useState('');
 const [selection,setSelection]=useState(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const unsaved=useRef(false);
 function leave(){return !busy&&(!unsaved.current||window.confirm('Закрыть без сохранения изменений заметки?'))}
 function dismiss(){if(leave())close()}
 const complete=linked(item);
 const choices=useMemo(()=>linkChoices(item,all),[all,item]);
 const target=choices.find(g=>g.id===selection);
 const local=target?.local?target:item.local?item:null;
 const hasCards=item.cards.length>0;
 const renamed=title.trim()!==item.name;
 useEffect(()=>{
  const node=ref.current;
  node.showModal();
  return ()=>node.close();
 },[]);
 async function commit(action,key=item.local?item.id:item.cards[0].key){
  if(busy)return;
  setBusy(true);setError('');
  const reverse=action==='merge'&&target.local;
  try{await save({action,key:reverse?target.id:key,name:reverse?target.name:title,
   targets:action==='merge'?[(reverse?item:target).cards[0].key]:[]})}
  catch(e){setError(e.message);setBusy(false)}
 }
 return <dialog ref={ref} className="cat-dialog product-modal" aria-labelledby="cat-title"
  onCancel={e=>{e.preventDefault();dismiss()}} onClick={e=>{if(e.target===ref.current)dismiss()}}>
  <div className="cat-body">
   <div className="product-modal-heading">
    <div>
     <div className="cat-title"><h2 id="cat-title">{item.name}</h2>
      <button aria-label="Изменить название" title="Изменить название" disabled={busy} onClick={()=>{
       if(leave()){unsaved.current=false;setTab('Маркетплейсы');setEditing(true)}
      }}><Pencil size={15}/></button>
     </div>
    </div>
    <button className="product-modal-close" disabled={busy} onClick={dismiss} aria-label="Закрыть"><X size={19}/></button>
   </div>
   <div className="cat-tabs">{['Обзор',...(hasCards?['Финансы']:[]),'Маркетплейсы',...(item.local?['Поставки','Движение товара']:[]),'Документы и заметки'].map(t=>
    <button key={t} aria-pressed={tab===t} onClick={()=>{if(t!==tab&&leave()){unsaved.current=false;setTab(t)}}}>{t}</button>)}</div>
   {hasCards&&(tab==='Маркетплейсы'||tab==='Обзор')&&<div className="cat-modebar">
    <ModeSwitch mode={mode} setMode={setMode}/>
    <span>{days[0].split('-').reverse().join('.')} — {days.at(-1).split('-').reverse().join('.')}</span>
   </div>}
   {tab==='Обзор'&&<>
    {hasCards?<Stats cards={item.cards} days={days} mode={mode}/>:<>
     <p className="cat-note">{item.markets?.length?'Нет данных от подключённых площадок':'Без привязки к маркетплейсам'}</p>
     {item.article&&<p className="cat-note">Артикул · {item.article}</p>}
     <Purchases api={api} id={item.id}/>
    </>}
    <button className="cat-action" onClick={()=>setTab('Маркетплейсы')}><Link2 size={16}/>{complete?'Управлять связью и названием':'Привязать карточку'}</button>
   </>}
   {tab==='Маркетплейсы'&&<>
    {(editing||target)&&!target?.local&&<label className="cat-field">Название в ИСК<input autoFocus={editing} value={title} maxLength={300} onChange={e=>setTitle(e.target.value)}/></label>}
    <div className="cat-listings">
    {item.cards.map(c=><Listing key={c.key} mode={mode} card={c} account={accounts.get(c.account)} disabled={busy}
     detach={complete||item.local?()=>{if(window.confirm('Отделить «'+c.name+'» в самостоятельный товар? Файлы и заметки сохранятся.'))commit('detach',c.key)}:null}/>)}
    </div>
    {item.cards.filter(c=>c.market==='wb').map(c=><WbStockHistory key={c.key} api={api} card={c} updated={accounts.get(c.account)?.updated}/>)}
    {!complete&&!choices.length&&<p className="cat-note">Нет свободных карточек для привязки.</p>}
    {choices.length>0&&<>
     <h3>Добавить карточку</h3>
     <input type="search" aria-label="Поиск карточек" placeholder="Название, артикул, SKU или штрихкод" value={query} onChange={e=>{setQuery(e.target.value);setSelection(null)}}/>
     <div className="cat-options">
      {choices.filter(g=>found(g,query)).map(g=>{
       const key=g.id;
       return <label key={key}><input type="checkbox" checked={selection===key}
        onChange={e=>setSelection(e.target.checked?key:null)}/>
        <span><b>{g.name}</b>
         {g.local&&<small>Товар ИСК{g.article&&" · "+g.article}</small>}
         {g.cards.map(c=><small key={c.key}>{accounts.get(c.account).display} · Артикул {c.offer_id||c.id}</small>)}
         {g.score>0&&<em>{['','Похожее название','Совпадает артикул продавца','Совпадает штрихкод'][g.score]}</em>}
        </span>
       </label>;
      })}
     </div>
    </>}
    {(renamed||target||(!item.local&&!complete&&!item.cards[0].title))&&<div className="cat-footer">
     <button className="primary" disabled={busy||!title.trim()}
       onClick={()=>commit(target?'merge':'rename')}>{target?(local?'Привязать карточку':'Объединить 2 карточки'):renamed?'Сохранить название':'Оставить отдельным товаром'}</button>
    </div>}
   </>}
   {tab==='Финансы'&&!hasCards&&<p className="cat-note">Нет связанных карточек маркетплейсов.</p>}
   {tab==='Финансы'&&hasCards&&<ProductFinance api={api} item={item} days={days} accounts={accounts}/>}
   {tab==='Поставки'&&<Purchases api={api} id={item.id}/>}
   {tab==='Движение товара'&&<Fifo api={api} id={item.id} days={days}/>}
   {tab==='Документы и заметки'&&<ProductDetails key={item.id} embedded unsaved={unsaved} product={item.local?{account:"isk",id:item.id,group:item.id}:item.cards[0]}/>}
   {error&&<p role="alert" className="notice">{error}</p>}
  </div>
 </dialog>;
}


export default function Catalog({api,updated,refreshing}){
 const [params,setParams]=useSearchParams();
 const location=useLocation(),navigate=useNavigate();
 const date=params.get('day');
 const finance=params.get('tab')==='finance'&&params.has('product')&&/^\d{4}-\d{2}-\d{2}$/.test(date)
  &&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date&&date<=closedRange(1).to;
 const [range,setRange]=useState(()=>finance?{from:date,to:date}:closedRange(14));
 const [period,setPeriod]=useState(finance?0:14);
 const [mode,setMode]=useState(finance?'sales':'orders');
 const unit=mode==='orders'?'Заказано / сут.':'Продано / сут.';
 const columns=[['name','Товар'],['ozon','Ozon',unit],['wb','WB',unit],['rate','Всего',unit],
  ['stock','На складе МП','Остаток, шт.'],['cover','Запас, дн.',basis(mode)]];
 const [draft,setDraft]=useState(range);
 const [query,setQuery]=useState(''),[market,setMarket]=useState('');
 const [data,setData]=useState(null),[error,setError]=useState('');
 const [sort,setSort]=useState({key:'name',direction:1});
 const [selected,select]=useState(()=>params.get('product'));
 function dismiss(){
  if(finance&&location.state?.fromToday){navigate(-1);return}
  select(null);
  if(params.has('product'))setParams({}, {replace:true});
 }
 const [initialTab,setInitialTab]=useState(finance?'Финансы':'Обзор');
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
 const all=useMemo(()=>groups(data?.cards||[],data?.products||[]),[data]);
 const accounts=useMemo(()=>accountNames(data?.accounts||[]),[data]);
 const rows=useMemo(()=>all.filter(g=>!g.cards.some(c=>c.retired)&&found(g,query)).map(g=>{
  if(market==='unlisted'&&(!g.local||g.markets.length))return null;
  const cards=g.cards.filter(c=>!market||c.market===market);
  return cards.length||(!g.cards.length&&(!market||market==='unlisted'))?{...g,...metrics(cards,mode)}:null;
 }).filter(Boolean).sort((a,b)=>{
  const x=a[sort.key],y=b[sort.key];
  if(x==null||y==null)return Number(x==null)-Number(y==null);
  return sort.direction*(typeof x==='string'?x.localeCompare(y,'ru'):x-y);
 }),[all,query,market,sort,mode]);
 const current=Math.min(page,Math.max(0,Math.ceil(rows.length/40)-1));
 const item=all.find(g=>g.id===selected);
 function apply(next){setData(null);setRange(next);setPage(0)}
 async function save(change){
  await api('/catalog',{...change,revision:data.revision});
  dismiss();setReload(n=>n+1);setPage(0);setQuery('');
 }
 return <section className="panel cat">
  <div className="panel-title"><h3>Товары</h3><span className="badge">{rows.length} из {all.filter(g=>!g.cards.some(c=>c.retired)).length}{!!data?.cards.length&&' · На площадках '+data.cards.length}</span></div>
  <div className="cat-flex cat-tools">
   <label className="cat-search"><Search size={16}/><input aria-label="Поиск товаров" type="search" value={query} placeholder="Название, артикул, SKU, штрихкод" onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
   <select aria-label="Маркетплейс" value={market} onChange={e=>{setMarket(e.target.value);setPage(0)}}>
    <option value="">Все площадки</option><option value="unlisted">Без привязки</option><option value="ozon">Ozon</option><option value="wb">Wildberries</option>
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
   <div className="cat-modebar">
    <ModeSwitch mode={mode} setMode={setMode}/>
    <span>{shortDate(range.from)} — {shortDate(range.to)} · {mode==='orders'?'Заказано, шт.':'Продано за вычетом возвратов, шт.'}</span>
   </div>
   {data.accounts.filter(a=>!a.updated||a.warning).map(a=><p className="notice" key={a.id}>{accounts.get(a.id).display} — {a.warning||'остатки ещё не загружены'}</p>)}
   {rows.length?<div className="cat-grid"><table aria-label="Общий каталог товаров">
    <thead><tr>{columns.map(([key,label,caption])=><th key={key} aria-sort={sort.key===key?(sort.direction===1?'ascending':'descending'):'none'}>
     <button onClick={()=>{setSort({key,direction:sort.key===key?-sort.direction:key==='name'?1:-1});setPage(0)}}>
      <span>{label}{caption&&<small>{caption}</small>}</span>{sort.key===key&&(sort.direction===1?<ArrowUp size={13}/>:<ArrowDown size={13}/>)}
     </button>
    </th>)}</tr></thead>
    <tbody>{rows.slice(current*40,current*40+40).map(g=><tr key={g.id} onClick={()=>open(g.id)}>
     <td><button className="cat-name" onClick={()=>open(g.id)}>{g.name}</button>
      <div className="cat-flex">{[...new Set(g.cards.map(c=>c.market))].map(m=><Badge key={m} market={m}/>)}
       {g.local&&<button className="cat-link cat-history" onClick={e=>{e.stopPropagation();open(g.id,'Поставки')}}>Поставки</button>}
       {!g.cards.length&&<span className="cat-standalone">{g.markets.length?'Нет данных':'Без привязки'}</span>}
       <button className="cat-link" onClick={e=>{e.stopPropagation();open(g.id,'Маркетплейсы')}}>
        <Link2 size={13}/>{linked(g)?'Связано':'Связать'}
       </button>
       {mode==='sales'?<SalesCoverage channels={g.channels} days={data.days.length}/>
        :g.cards.length>0&&g.active.count<data.days.length&&<small className="cat-partial" title="Среднее за дни с данными по всем выбранным карточкам">{g.active.count} из {data.days.length} дн.</small>}
      </div>
     </td>
     <td>{num(g.ozon)}</td><td>{num(g.wb)}</td><td><strong>{num(g.rate)}</strong></td><td>{num(g.stock)}</td>
     <td><span className={g.cover==null?'':g.cover<=14?'cat-low':g.cover<=21?'cat-mid':''}>{num(g.cover)}</span></td>
    </tr>)}</tbody>
   </table></div>:<p className="cat-note">{all.length?'Ничего не найдено. Измените поиск или фильтр.':'Товары появятся после создания поставки или подключения кабинета.'}</p>}
   {rows.length>40&&<div className="cat-flex cat-range"><button disabled={!current} onClick={()=>setPage(current-1)}>Назад</button>
     {current+1} / {Math.ceil(rows.length/40)}<button disabled={(current+1)*40>=rows.length} onClick={()=>setPage(current+1)}>Далее</button></div>}
   {mode==='sales'&&market!=='ozon'&&data.accounts.some(a=>a.provisional.length>0)&&<p className="cat-note">Для части дней WB использована оперативная статистика до публикации подробного отчёта.</p>}
   {item&&<ProductDialog mode={mode} setMode={setMode} initialTab={initialTab} key={item.id} item={item} all={all} accounts={accounts} days={data.days} close={dismiss} save={save} api={api}/>}
  </>}
 </section>;
}
