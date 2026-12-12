import DigitizationPeriodPicker from './DigitizationPeriodPicker';
import {wbPlanningCoverage,wbPlanningDefaultPeriod,wbPlanningForecast,wbPlanningMissingDays,wbPlanningSyncPeriod} from './wb-planning-data.mjs';
import './wbPlanning.css';
import {ForecastBreakdown, ForecastControls} from './ForecastLayout';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Database,RefreshCw} from 'lucide-react';
import ForecastProductCard from './ForecastProductCard';
import {wbSupplyPlan} from './wb-supply-plan.mjs';

const number = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format;
const rateNumber = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3}).format;
const models = {FBW:'Склады WB · FBW',FBS:'Склады продавца · FBS'};

export default function WbSupplyPlan({data, busy, error, refresh}) {
 const [horizon,setHorizon] = useState(30);
 const [lead,setLead] = useState('14');
 const [mode,setMode] = useState('all');
 const [query,setQuery] = useState('');
 const [only,setOnly] = useState(false);
 const {activity,stocks}=data||{};
 const [period,setPeriod]=useState(()=>wbPlanningDefaultPeriod(activity));
 const periodChosen=useRef(Boolean(activity));
 useEffect(()=>{
  if(!periodChosen.current&&activity){setPeriod(wbPlanningDefaultPeriod(activity));periodChosen.current=true}
 },[activity]);
 const choosePeriod=range=>{periodChosen.current=true;setPeriod(range)};
 const coverage=wbPlanningCoverage(activity,period);
 const forecast=wbPlanningForecast(stocks,activity,period);
 const observedDays=coverage.days;
 const missingDays=useCallback(range=>Promise.resolve(wbPlanningMissingDays(activity,range)),[activity]);
 const needsHistory=!coverage.complete;
 const update=()=>needsHistory
  ?refresh('account',wbPlanningSyncPeriod(activity,period),true)
  :refresh('stocks');
 const leadDays = Number(lead);
 const validLead = lead!==''&&Number.isInteger(leadDays)&&leadDays>=0&&leadDays<=365;
 const text = query.trim().toLocaleLowerCase('ru-RU');
 const groups = new Map();
 for(const row of forecast){
  if(mode!=='all'&&mode!==row.model)continue;
  const name = stocks?.products?.[row.nmId] || activity?.articles?.[row.nmId];
  if(![name,row.nmId].join(' ').toLocaleLowerCase('ru-RU').includes(text))continue;
  const group = groups.get(row.nmId)||{article:row.nmId,name,rows:[]};
  const plan = wbSupplyPlan(row,observedDays,horizon,validLead?leadDays:0);
  group.rows.push(validLead?plan:{...plan,required:null,runsOutBeforeDelivery:false});
  groups.set(row.nmId,group);
 }
 const cards = [...groups.values()].map(group=>{
  const known = group.rows.filter(row=>row.required!==null);
  const knownStocks = group.rows.filter(row=>Number.isFinite(row.stock));
  const rates = group.rows.filter(row=>row.rate!==null);
  return {...group,
   urgent:group.rows.some(row=>row.runsOutBeforeDelivery),
   missing:known.length<group.rows.length,
   total:known.length?known.reduce((sum,row)=>sum+row.required,0):null,
   stock:knownStocks.length?knownStocks.reduce((sum,row)=>sum+row.stock,0):null,
   rate:rates.length?rates.reduce((sum,row)=>sum+row.rate,0):null,
  };
 }).filter(group=>!only||group.total>0)
  .sort((a,b)=>Number(b.urgent)-Number(a.urgent)||(b.total??-1)-(a.total??-1)||
    (a.name||a.article).localeCompare(b.name||b.article,'ru'));


 return <section className="panel replenishment-panel" aria-busy={busy}>
  <ForecastControls title="Планирование поставок" busyText={busy&&'Обновляем данные WB…'}
   horizon={horizon} setHorizon={setHorizon} horizonLabel="Запас после поставки"
   mode={mode} setMode={setMode} modes={[['all','Все модели'],['FBW','Склады WB'],['FBS','Склады продавца']]}
   modeLabel="Модель продаж" query={query} setQuery={setQuery}/>
  <div className="wb-planning-settings">
   <div><label className="field"><span>Срок поставки, дней</span><input type="number" min="0" max="365" step="1"
    value={lead} onChange={event=>setLead(event.target.value)}/></label>
    <label className="check"><input type="checkbox" checked={only} onChange={event=>setOnly(event.target.checked)}/>Только к пополнению</label>
   </div>
   <div className="wb-planning-period"><div className="field"><span>Период заказов</span></div>
    <DigitizationPeriodPicker period={period} onChange={choosePeriod} includeToday loadMissingDays={missingDays} coverageVersion={activity?.at}/>
    <div className="wb-planning-data-status">
     <span className={needsHistory?'missing':''}><Database size={15}/>{coverage.complete?'История загружена · '+observedDays+' дн.':coverage.valid?(coverage.missing.length?'Загружено '+(observedDays-coverage.missing.length)+' из '+observedDays+' дн.':'Нужна детализация заказов по дням'):'Выберите период до 90 дней'}</span>
     <button type="button" className="primary" disabled={busy||!coverage.valid||(!data&&!error)} onClick={update}>
      <RefreshCw size={15}/>{needsHistory?(activity?'Догрузить данные':'Загрузить данные'):'Обновить остатки'}
     </button>
    </div>
   </div>
  </div>
  <div className="wb-planning-source"><Database size={15}/><p>
   {coverage.complete?`Заказы без отмен за ${period.from.split('-').reverse().join('.')} — ${period.to.split('-').reverse().join('.')} взяты из сохранённой истории «Обзора». `:'Для расчёта нужны все дни выбранного периода. '}
   {stocks?.at&&`Остатки на ${new Date(stocks.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})}. `}
   Расчёт отдельно для FBW и FBS по среднему числу заказов за календарный день.
  </p></div>
  {!coverage.valid&&<p className="forecast-warning" role="alert">Выберите период в пределах последних 90 дней с окончанием не позже сегодня.</p>}
  {!validLead&&<p className="forecast-warning">Укажите срок поставки от 0 до 365 дней.</p>}
  {error&&<p className="forecast-warning" role="alert">{error}</p>}
  {!forecast.length&&<div className="empty"><h3>{!data?'Читаем сохранённые данные…':needsHistory?'Недостаточно истории за выбранный период':!stocks?'Остатки пока не загружены':'Нет товаров для расчёта'}</h3><p>{needsHistory?'Уже загруженные в «Обзоре» дни используются автоматически. Для недостающих нажмите «'+(activity?'Догрузить данные':'Загрузить данные')+'».':!stocks?'История уже есть. Нажмите «Обновить остатки».':'Проверьте наличие товаров в отчёте WB.'}</p></div>}
  {forecast.length>0&&cards.length===0&&<div className="empty"><h3>Товары не найдены</h3><p>Проверьте поиск и фильтры.</p></div>}
  {cards.map(group=><ForecastProductCard key={group.article} name={group.name} article={group.article} metrics={<>
   <div className="forecast-product-total">
    <strong>{group.stock===null?'—':<>{number(group.stock)} <small>ед.</small></>}</strong><span>Доступный остаток</span>
   </div>
   <div className="forecast-product-rate">
    <strong>{group.rate===null?'—':rateNumber(group.rate)+' ед./день'}</strong><span>Темп заказов</span>
   </div>
   <div className="forecast-product-secondary">{group.urgent&&<strong className="coverage danger">Запас закончится до поставки</strong>}</div>
   <div className="forecast-product-plan">
    {group.total!==null&&<><strong>{number(group.total)} ед.</strong><span>К пополнению</span></>}
    {group.missing&&<small>{group.total===null?'Расчёт недоступен':'Частичный расчёт'}</small>}
   </div>
  </>}>
   <ForecastBreakdown headers={['Модель продаж','Остаток','Скорость расхода','Хватит на','К пополнению']}
    rows={group.rows.map(row=>({
     key:row.model,
     name:models[row.model],
     stock:<strong>{row.stock===null?'—':<>{number(row.stock)} <small>ед.</small></>}</strong>,
     rate:<strong>{row.rate===null?'—':rateNumber(row.rate)+' ед./день'}</strong>,
     coverage:row.daysLeft!==null
      ?<span className={row.runsOutBeforeDelivery?'coverage danger':'coverage'}>{number(row.daysLeft)} дн.</span>
      :<small>{row.stock===null?'Нет данных об остатке':row.orders===0?'Нет заказов':'—'}</small>,
     replenishment:<strong>{row.required===null?'—':<>{number(row.required)} <small>ед.</small></>}</strong>,
    }))}/>
  </ForecastProductCard>)}
 </section>;
}
