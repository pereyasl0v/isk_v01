import {useCallback,useEffect,useRef,useState} from 'react';
import {CalendarDays,ChevronDown,ChevronLeft,ChevronRight,X} from 'lucide-react';
import {getDigitizationPeriod} from './digitization-period.mjs';
import './digitizationCached.css';

const parseIso=value=>{
 const [year,month,day]=String(value||'').split('-').map(Number);
 return new Date(year,month-1,day);
};
const isoDate=date=>[
 date.getFullYear(),
 String(date.getMonth()+1).padStart(2,'0'),
 String(date.getDate()).padStart(2,'0')
].join('-');
const monthStart=date=>new Date(date.getFullYear(),date.getMonth(),1);
const addMonths=(date,count)=>new Date(date.getFullYear(),date.getMonth()+count,1);
const monthEnd=date=>new Date(date.getFullYear(),date.getMonth()+1,0);
const monthLabel=date=>date.toLocaleDateString('ru-RU',{month:'long',year:'numeric'});
const displayDate=value=>value?parseIso(value).toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric'}):'';
const weekdayLabels=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];

function MonthCalendar({month,missingDays,rangeFrom,rangeTo,rangePreview,maxDate,onSelectDay,onHoverDay}){
 const first=monthStart(month);
 const offset=(first.getDay()+6)%7;
 const dayCount=monthEnd(month).getDate();
 const cellCount=Math.ceil((offset+dayCount)/7)*7;
 const cells=Array.from({length:cellCount},(_,index)=>new Date(first.getFullYear(),first.getMonth(),index-offset+1));
 return <div className="digitization-month">
  <div className="digitization-month-title">{monthLabel(month)}</div>
  <div className="digitization-weekdays">{weekdayLabels.map(day=><span key={day}>{day}</span>)}</div>
  <div className="digitization-month-days">
   {cells.map(day=>{
    const iso=isoDate(day);
    const outside=day.getMonth()!==month.getMonth();
    const disabled=outside||iso>maxDate;
    const missing=missingDays.has(iso);
    const start=iso===rangeFrom;
    const end=Boolean(rangeTo)&&iso===rangeTo;
    const previewActive=Boolean(rangePreview?.from&&rangePreview?.to&&rangePreview.from!==rangePreview.to);
    const activeFrom=previewActive?rangePreview.from:rangeFrom;
    const activeTo=previewActive?rangePreview.to:rangeTo;
    const inRange=Boolean(activeFrom&&activeTo&&iso>activeFrom&&iso<activeTo);
    const previewEdge=previewActive&&(iso===rangePreview.from||iso===rangePreview.to);
    const classes=['digitization-day'];
    if(outside)classes.push('outside');
    if(missing)classes.push('missing');
    if(inRange)classes.push('in-range');
    if(start||end||previewEdge)classes.push('range-edge');
    return <button
     type="button"
     key={iso}
     className={classes.join(' ')}
     disabled={disabled}
     aria-label={displayDate(iso)+(missing?' — нет данных':'')}
     aria-pressed={start||end||inRange}
     title={missing?'Нет локальных данных за этот день':'Есть локальные данные за этот день'}
     onMouseEnter={()=>onHoverDay(disabled?null:iso)}
     onMouseLeave={()=>onHoverDay(null)}
     onClick={()=>onSelectDay(iso)}
    >{day.getDate()}</button>;
   })}
  </div>
 </div>;
}

export default function DigitizationPeriodPicker({period,onChange,loadMissingDays,coverageVersion,initialPreset=null}){
 const {from:dateFrom,to:dateTo}=period;
 const maxClosedDay=getDigitizationPeriod(1).to;
 const [selectedPreset,setSelectedPreset]=useState(initialPreset);
 const [calendarOpen,setCalendarOpen]=useState(false);
 const calendarTrigger=useRef(null);
 const previousMonthButton=useRef(null);
 const [calendarMonth,setCalendarMonth]=useState(()=>monthStart(parseIso(dateFrom)));
 const [rangeDraft,setRangeDraft]=useState(null);
 const [hoveredCalendarDay,setHoveredCalendarDay]=useState(null);
 const [calendarMissing,setCalendarMissing]=useState(new Set());
 const [calendarCoverageLoading,setCalendarCoverageLoading]=useState(false);

 const closeCalendar=useCallback(()=>{
  setCalendarOpen(false);
  setRangeDraft(null);
  setHoveredCalendarDay(null);
  calendarTrigger.current?.focus({preventScroll:true});
 },[]);

 useEffect(()=>{
  if(!calendarOpen)return;
  previousMonthButton.current?.focus({preventScroll:true});
  function dismiss(event){
   if(event.key==='Escape')closeCalendar();
  }
  document.addEventListener('keydown',dismiss);
  return()=>document.removeEventListener('keydown',dismiss);
 },[calendarOpen,closeCalendar]);

 const choosePreset=preset=>{
  const range=preset==='month'
   ? {from:isoDate(new Date(parseIso(maxClosedDay).getFullYear(),parseIso(maxClosedDay).getMonth(),1)),to:maxClosedDay}
   : getDigitizationPeriod(preset==='yesterday'?1:preset);
  onChange(range);
  setSelectedPreset(preset);
  setCalendarMonth(monthStart(parseIso(range.from)));
  closeCalendar();
 };

 useEffect(()=>{
  if(!calendarOpen||!loadMissingDays)return;
  let live=true;
  const from=isoDate(monthStart(calendarMonth));
  const visibleEnd=isoDate(monthEnd(addMonths(calendarMonth,1)));
  const to=visibleEnd>maxClosedDay?maxClosedDay:visibleEnd;
  if(to<from){setCalendarMissing(new Set());setCalendarCoverageLoading(false);return;}
  setCalendarCoverageLoading(true);
  Promise.resolve().then(()=>loadMissingDays({from,to}))
   .then(days=>{if(live)setCalendarMissing(new Set(days));})
   .catch(()=>{if(live)setCalendarMissing(new Set());})
   .finally(()=>{if(live)setCalendarCoverageLoading(false);});
  return()=>{live=false};
 },[calendarOpen,calendarMonth,maxClosedDay,loadMissingDays,coverageVersion]);

 const selectCalendarDay=day=>{
  if(!rangeDraft){
   setRangeDraft({from:day,to:null});
   setSelectedPreset(null);
   return;
  }
  let from=rangeDraft.from;
  let to=day;
  if(to<from){const swap=from;from=to;to=swap;}
  onChange({from,to});
  setSelectedPreset(null);
  closeCalendar();
 };

 const rangeFrom=rangeDraft?.from||dateFrom;
 const rangeTo=rangeDraft?rangeDraft.to:dateTo;
 const rangePreview=rangeDraft?.from&&hoveredCalendarDay
  ? {from:hoveredCalendarDay<rangeDraft.from?hoveredCalendarDay:rangeDraft.from,to:hoveredCalendarDay<rangeDraft.from?rangeDraft.from:hoveredCalendarDay}
  : null;
 const presetItems=[
  {id:'yesterday',label:'Вчера'},
  {id:7,label:'7 дней'},
  {id:14,label:'14 дней'},
  {id:30,label:'30 дней'},
  {id:'month',label:'Текущий месяц'},
  {id:90,label:'90 дней'}
 ];

 return (
     <div className="digitization-range-control">
      <button
       type="button"
       className="digitization-range-trigger"
       ref={calendarTrigger}
       aria-expanded={calendarOpen}
       aria-haspopup="dialog"
       onClick={()=>{
        if(!calendarOpen){
         setCalendarMonth(monthStart(parseIso(dateFrom)));
         setRangeDraft(null);
         setHoveredCalendarDay(null);
        }
        setCalendarOpen(!calendarOpen);
       }}
      >
       <CalendarDays size={17}/>
       <span>{rangeDraft?displayDate(rangeDraft.from)+' — выберите конец':displayDate(dateFrom)+' — '+displayDate(dateTo)}</span>
       <ChevronDown size={16}/>
      </button>
      {calendarOpen&&<>
       <div className="digitization-calendar-backdrop" aria-hidden="true" onClick={closeCalendar}/>
       <div className="digitization-range-popover" role="dialog" aria-label="Выбор периода">
       <div className="digitization-calendar-area">
        <div className="digitization-calendar-topbar">
         <button type="button" aria-label="Предыдущий месяц" ref={previousMonthButton} onClick={()=>setCalendarMonth(month=>addMonths(month,-1))}><ChevronLeft size={17}/></button>
         <strong>{monthLabel(calendarMonth)}<span className="digitization-next-month-label"> — {monthLabel(addMonths(calendarMonth,1))}</span></strong>
         <button type="button" aria-label="Следующий месяц" disabled={monthStart(addMonths(calendarMonth,1))>monthStart(parseIso(maxClosedDay))} onClick={()=>setCalendarMonth(month=>addMonths(month,1))}><ChevronRight size={17}/></button>
        </div>
        <div className="digitization-months">
         <MonthCalendar month={calendarMonth} missingDays={calendarMissing} rangeFrom={rangeFrom} rangeTo={rangeTo} rangePreview={rangePreview} maxDate={maxClosedDay} onSelectDay={selectCalendarDay} onHoverDay={setHoveredCalendarDay}/>
         <MonthCalendar month={addMonths(calendarMonth,1)} missingDays={calendarMissing} rangeFrom={rangeFrom} rangeTo={rangeTo} rangePreview={rangePreview} maxDate={maxClosedDay} onSelectDay={selectCalendarDay} onHoverDay={setHoveredCalendarDay}/>
        </div>
        <div className="digitization-calendar-legend">
         <span className="digitization-missing-key"/><span>Нет данных</span>
         {calendarCoverageLoading&&<small>Проверяем локальную базу…</small>}
        </div>
       </div>
       <aside className="digitization-calendar-presets">
        <strong>Быстрый выбор</strong>
        {presetItems.map(item=><button
         type="button"
         key={item.id}
         className={selectedPreset===item.id?'active':''}
         onClick={()=>choosePreset(item.id)}
        >{item.label}</button>)}
        <button type="button" className="digitization-calendar-close" onClick={closeCalendar}><X size={14}/> Закрыть</button>
       </aside>
      </div></>}
     </div>
 );
}
