export function ForecastControls({
 title, busyText, horizon, setHorizon, horizonLabel, mode, setMode, modes, modeLabel, query, setQuery,
}) {
 return <>
  <div className="forecast-header">
   <h3>{title}</h3>
   {busyText&&<span className="forecast-loading-indicator" role="status"><span className="modern-loader-ring" aria-hidden="true"/>{busyText}</span>}
   <div className="forecast-period">
    <span className="forecast-period-label">{horizonLabel}</span>
    <div className="forecast-windows" role="group" aria-label={horizonLabel}>
     {[30,60,90].map(days=><button type="button" key={days} aria-pressed={horizon===days}
      className={horizon===days?'selected':''} onClick={()=>setHorizon(days)}>{days} дней</button>)}
    </div>
   </div>
  </div>
  <div className="forecast-controls">
   <div className="forecast-levels" role="group" aria-label={modeLabel}>
    {modes.map(([value,label])=><button type="button" key={value} aria-pressed={mode===value}
     className={mode===value?'active':''} onClick={()=>setMode(value)}><strong>{label}</strong></button>)}
   </div>
   <label className="search forecast-search"><input aria-label="Поиск товара" placeholder="Название или артикул"
    value={query} onChange={event=>setQuery(event.target.value)}/></label>
  </div>
 </>;
}

export function ForecastBreakdown({headers, rows}) {
 return <div className="warehouse-grid">
  <div className="warehouse-grid-head" aria-hidden="true">{headers.map(label=><span key={label}>{label}</span>)}</div>
  {rows.map(({key,name,stock,rate,coverage,replenishment})=><div className="warehouse-grid-row" key={key}>
   <div className="warehouse-place"><strong>{name}</strong></div>
   <div className="warehouse-stock"><span className="warehouse-mobile-label">{headers[1]}</span>{stock}</div>
   <div className="warehouse-rate"><span className="warehouse-mobile-label">{headers[2]}</span>{rate}</div>
   <div className="warehouse-cover"><span className="warehouse-mobile-label">{headers[3]}</span>{coverage}</div>
   <div className="warehouse-replenishment"><span className="warehouse-mobile-label">{headers[4]}</span>{replenishment}</div>
  </div>)}
 </div>;
}
