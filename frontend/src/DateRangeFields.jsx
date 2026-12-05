export default function DateRangeFields({period, setPeriod, fromLabel, toLabel}) {
 return <div className="date-range-fields">
  <label className="field">{fromLabel}
   <input type="date" value={period.from} onChange={event=>setPeriod({...period,from:event.target.value})}/>
  </label>
  <label className="field">{toLabel}
   <input type="date" value={period.to} onChange={event=>setPeriod({...period,to:event.target.value})}/>
  </label>
 </div>;
}
