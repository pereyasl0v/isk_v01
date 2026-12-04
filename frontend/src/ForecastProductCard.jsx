export default function ForecastProductCard({name, article, context, metrics, children}) {
 return <details className="forecast-product-card">
  <summary className="forecast-product-summary">
   <div className="forecast-product-main">
    {name&&<strong>{name}</strong>}
    <div className="forecast-product-meta">
     {article!=null&&<span>Артикул: {article}</span>}
     {context}
    </div>
   </div>
   {metrics}
   <span className="forecast-expand-arrow" aria-hidden="true">⌄</span>
  </summary>
  <div className="forecast-product-details">{children}</div>
 </details>;
}
