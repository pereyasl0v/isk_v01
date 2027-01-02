export const costKey=row=>[row.nmId,row.size,row.barcode].join('|');

export function wbPeriodMetrics(snapshot,inputs,fifoCost){
 if(!snapshot)return null;
 const {costs,tax_rate:taxRate}=inputs.values;
 const dayCount=Math.max(0,1+(Date.parse(snapshot.end)-Date.parse(snapshot.start))/86400000);
 const reports=snapshot.reports||[];
 const items=snapshot.items||[];
 const totals=snapshot.totals||{};
 const complete=reports.length>0&&reports.every(report=>report.detail);
 const covered=inputs.loaded&&complete&&(fifoCost===undefined?items.every(row=>costs[costKey(row)]!=null):fifoCost!=null);
 const cogs=covered?fifoCost??items.reduce((sum,row)=>sum+row.quantity*costs[costKey(row)],0):null;
 const realized=totals.sales;
 const tax=inputs.loaded&&Number.isFinite(realized)?Math.round(Math.max(0,realized)*taxRate)/100:null;
 const profit=covered&&tax!=null?Math.round((totals.payable-cogs-tax)*100)/100:null;
 const reportedDays=new Set(reports.map(row=>row.start));
 const periodComplete=reportedDays.size===dayCount&&!snapshot.cache?.missing_days?.length&&!snapshot.cache?.pending_days?.length;
 return {dayCount,reports,items,complete,covered,reportedDays,periodComplete,
  values:{...totals,profit,cogs,tax}};
}
