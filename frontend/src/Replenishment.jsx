import {ForecastBreakdown, ForecastControls} from './ForecastLayout';
import ForecastProductCard from './ForecastProductCard';
import React,{useEffect,useMemo,useState} from 'react';

const n=v=>v===null||v===undefined?'—':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(v);
const rateFormat=v=>v===null||v===undefined?'—':new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:3}).format(v);
const moscow={timeZone:'Europe/Moscow'};
const date=v=>v?new Date(v).toLocaleDateString('ru-RU',moscow):'—';

function Days({value}){
  const className='coverage '+(
    value.state==='empty'?'danger':
    value.days_left!==null&&value.days_left<7?'attention':''
  );
  const label=value.state==='estimated'?n(value.days_left)+' дн.':
    value.state==='empty'?'Нет в наличии':
    value.state==='no_orders'?'Нет продаж':'—';
  return <span className={className}>{label}</span>;
}

function planWarehouses(warehouses=[],days=0){
  const rows=warehouses.map(w=>{
    const known=Number.isFinite(w.available)&&Number.isFinite(w.rate);
    const required=known?Math.max(0,Math.ceil(w.rate*days-w.available-1e-9)):null;
    return {...w,replenishment_quantity:required};
  });
  const unknown=rows.filter(w=>w.replenishment_quantity===null).length;
  return {rows,total:rows.reduce((sum,w)=>sum+(w.replenishment_quantity??0),0),unknown};
}
function combinedRate(warehouses=[]){
  if(!warehouses.length||warehouses.some(w=>!Number.isFinite(w.rate)))return null;
  return warehouses.reduce((sum,w)=>sum+w.rate,0);
}

function WarehouseList({warehouses=[],periodDays=0}){
  const [showAll,setShowAll]=useState(false);
  const [sort,setSort]=useState(null);
  const changeSort=key=>setSort(current=>({key,direction:current?.key===key&&current.direction==='asc'?'desc':'asc'}));
  const ordered=useMemo(()=>{
    const priority={empty:0,estimated:1,unknown_stock:2,unknown_rate:3,no_orders:4};
    return [...warehouses].sort((a,b)=>{
      if(sort){
        const value=row=>sort.key==='days_left'
          ?row.state==='empty'?0:row.state==='estimated'?row.days_left:null
          :row[sort.key];
        const left=value(a),right=value(b);
        const leftKnown=Number.isFinite(left),rightKnown=Number.isFinite(right);
        if(leftKnown!==rightKnown)return leftKnown?-1:1;
        if(leftKnown&&left!==right)return (left-right)*(sort.direction==='asc'?1:-1);
        return (a.warehouse_name||'').localeCompare(b.warehouse_name||'','ru')||String(a.warehouse_id).localeCompare(String(b.warehouse_id));
      }
      const rank=(priority[a.state]??5)-(priority[b.state]??5);
      if(rank!==0)return rank;
      if(a.state==='estimated')return (a.days_left??Infinity)-(b.days_left??Infinity);
      return (a.warehouse_name||'').localeCompare(b.warehouse_name||'','ru');
    });
  },[warehouses,sort]);
  const plan=planWarehouses(ordered,periodDays);
  const visible=showAll?plan.rows:plan.rows.slice(0,6);

  if(!ordered.length)return <div className="forecast-empty-warehouses">Нет складов для отображения.</div>;

  return <div className="warehouse-breakdown">
    <ForecastBreakdown headers={['Склад','Остаток','Скорость расхода','Хватит на','К отгрузке']}
      sort={sort} onSort={changeSort} sortColumns={{1:'available',2:'rate',3:'days_left'}}
      rows={visible.map(w=>({
        key:w.warehouse_id,
        name:w.warehouse_name||'Склад Ozon',
        stock:<strong>{n(w.available)}{w.available!=null&&<small> ед.</small>}</strong>,
        rate:<strong>{Number.isFinite(w.rate)?rateFormat(w.rate)+' ед./день':'—'}</strong>,
        coverage:<><Days value={w}/>
          {w.state==='estimated'&&w.ends_at&&<small>до {date(w.ends_at)}</small>}</>,
        replenishment:w.replenishment_quantity===null
          ?<span className="forecast-plan-unknown">—</span>
          :<strong>{n(w.replenishment_quantity)} <small>ед.</small></strong>,
      }))}/>
    {ordered.length>6&&<button type="button" className="warehouse-more" onClick={()=>setShowAll(v=>!v)}>
      {showAll?'Свернуть список':'Показать все склады ('+n(ordered.length)+')'}
    </button>}
  </div>;
}

export default function Replenishment({inv,hist,api}){
  const [window,setWindow]=useState(30);
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [q,setQ]=useState('');
  const [mode,setMode]=useState('local');

  useEffect(()=>{
    let current=true;
    setError('');
    if(!inv?.at||!hist?.at)return()=>{current=false};
    setBusy(true);
    api('/replenishment',{window})
      .then(r=>{if(current)setData(r)})
      .catch(e=>{if(current)setError(e.message)})
      .finally(()=>{if(current)setBusy(false)});
    return()=>{current=false};
  },[window,inv?.at,hist?.at]);

  const catalogBySku=useMemo(()=>new Map((inv?.products||[]).map(product=>[String(product.sku),product])),[inv?.products]);
  const query=q.trim().toLowerCase();
  const displayWindow=data?.window??window;
  const rows=(data?.items||[]).map(item=>{
    const product=catalogBySku.get(String(item.sku));
    return {...item,name:product?.name||item.name||'Товар',article:product?.id??null};
  }).filter(item=>[item.name,item.article].join(' ').toLowerCase().includes(query));

  return <section className="panel replenishment-panel" aria-busy={busy}>
    <ForecastControls title="Прогноз пополнения" busyText={busy&&(data?'Обновляем прогноз…':'Загружаем прогноз…')}
      horizon={window} setHorizon={setWindow} horizonLabel="Период расчёта и отгрузки"
      mode={mode} setMode={setMode} modes={[['local','По складам'],['total','По товару']]}
      modeLabel="Уровень прогноза" query={q} setQuery={setQ}/>

    {error&&<p role="alert" className="forecast-warning">{error}</p>}
    {!inv?.at||!hist?.at?
      <div className="empty"><h3>Загрузите остатки и историю отправлений</h3><p>Нажмите «Обновить» рядом с номером кабинета.</p></div>:
    !data&&busy?
      <div className="forecast-loading-list" aria-hidden="true">
        {[0,1,2,3].map(index=><div className="forecast-skeleton-card" key={index}>
          <span className="forecast-skeleton forecast-skeleton-name"/>
          <span className="forecast-skeleton forecast-skeleton-total"/>
          <span className="forecast-skeleton forecast-skeleton-rate"/>
          <span className="forecast-skeleton forecast-skeleton-secondary"/>
          <span className="forecast-skeleton forecast-skeleton-plan"/>
        </div>)}
      </div>:
    data&&!rows.length?
      <div className="empty">Товары не найдены</div>:
    data?
      rows.map(p=>{
        const plan=planWarehouses(p.warehouses,displayWindow);
        const planAvailable=plan.rows.length>0&&plan.rows.some(w=>w.replenishment_quantity!==null);
        const speed=combinedRate(p.warehouses);
        return <ForecastProductCard key={p.sku} name={p.name} article={p.article??'—'}
          context={p.total.analysis_days<displayWindow&&<span>
           {p.total.rate!=null
             ? `${p.analysis_basis==='stock'?'С первого остатка FBO':'С первого заказа FBO'} · ${date(p.analysis_start)} · ${n(p.total.analysis_days)} дн.`
             : p.total.analysis_days===0?'Пока нет полных дней наблюдения':'Недостаточно истории для оценки скорости'}
          </span>} metrics={<>
            <div className="forecast-product-total">
              <strong>{n(p.total.available)} <small>ед.</small></strong>
              <span>Общий остаток</span>
            </div>
            <div className="forecast-product-rate">
              <strong>{speed===null?'—':rateFormat(speed)+' ед./день'}</strong>
              <span>Скорость расхода</span>
            </div>
            <div className="forecast-product-secondary">
              <strong>{n(p.warehouses.length)}</strong>
              <span>складов</span>
            </div>
            <div className="forecast-product-plan">
              <strong>{planAvailable?n(plan.total)+' ед.':'—'}</strong>
              <span>К отгрузке на {displayWindow} дней</span>
              {plan.unknown>0&&<small>{planAvailable?'Частично · ':''}{n(plan.unknown)} складов без данных</small>}
            </div>
          </>}>
            {mode==='local'?<>
              <WarehouseList warehouses={p.warehouses} periodDays={displayWindow}/>
            </>:<>
              <div className="pooled-metrics">
                <div>
                  <span>Общий остаток</span>
                  <strong>{n(p.total.available)} <small>ед.</small></strong>
                </div>
                <div>
                  <span>Скорость расхода</span>
                  <strong>{speed===null?'—':rateFormat(speed)+' ед./день'}</strong>
                </div>
                <div>
                  <span>К отгрузке на {displayWindow} дней</span>
                  <strong>{planAvailable?n(plan.total)+' ед.':'—'}</strong>
                  {plan.unknown>0&&<small className="pooled-subline">{planAvailable?'Частично · ':''}{n(plan.unknown)} складов без данных</small>}
                </div>
              </div>
            </>}
        </ForecastProductCard>;
      }) :
      <div className="empty">Не удалось загрузить прогноз. Попробуйте обновить данные.</div>
    }
  </section>;
}
