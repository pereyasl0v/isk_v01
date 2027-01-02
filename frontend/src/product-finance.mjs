import {priceReport} from './fifo-finance.mjs';
import {calculateDigitizationPeriodMetrics} from './digitization-comparison.mjs';
import {wbPeriodMetrics} from './wb-finance-metrics.mjs';

export const charges=['commission','acquiring','delivery','storage','ads','processing','other','penalties'];
const kopecks=value=>Math.round(value*100);
const ratios=row=>({
 ...row,
 margin:row.profit!=null&&row.gross>0?row.profit*100/row.gross:null,
 roi:row.profit!=null&&row.cogs>0?row.profit*100/row.cogs:null,
 perUnit:row.profit!=null&&row.units>0?Math.round(row.profit/row.units):null
});

// Use the exact period tax from digitization. Cumulative rounding preserves the last kopeck.
function itemTax(data,wb,code,rate){
 const tax=wb?wbPeriodMetrics(data.report,{loaded:true,values:{tax_rate:rate}},0).values.tax
  :calculateDigitizationPeriodMetrics(data.report,{}, {taxRate:rate},0).taxes;
 if(tax==null||!Number.isFinite(tax))throw Error('Проверьте ставку налога.');
 const bases=Object.entries(data.rows).sort(([a],[b])=>a.localeCompare(b))
   .map(([id,r])=>[id,(r.gross||0)-(r.discount||0)+(r.compensation||0)-(r.foreign||0)]).filter(([,base])=>base!==0);
 let cumulative=0,previous=0;
 for(const [id,value] of bases){
  cumulative+=value;
  const next=id===bases.at(-1)[0]?kopecks(tax):wb&&tax===0?0:Math.round(cumulative*rate/100);
  if(id===code)return next-previous;
  previous=next;
 }
 return 0;
}

export function itemFinance(data,card,index,rules,ozonRate){
 const wb=card.market==='wb',code=String(wb?card.id:card.sku);
 if(!code||code==='undefined')throw Error('Нет SKU для сверки.');
 const report=data.report;
 const lines=wb?report.items.filter(r=>String(r.nmId)===code):report.products.filter(r=>String(r.sku)===code);
 const units=lines.reduce((s,r)=>s+(wb?r.quantity:r.sales_quantity),0);
 const selected=wb?{...report,items:lines}:{...report,products:lines,metrics:{sales_quantity:units}};
 const fifo=priceReport(index.has(code)?new Map([[code,index.get(code)]]):new Map(),card.market,selected,data.costs,rules);
 const row=data.rows[code]||{};
 const rate=wb?data.rate:ozonRate;
 const tax=itemTax(data,wb,code,rate);
 const gross=row.gross||0;
 const cogs=fifo.error?null:kopecks(fifo.total);
 const unknown=Object.keys(data.unassigned).length>0;
 const error=fifo.error||(unknown?'Часть сумм кабинета не удалось распределить.':'');
 const profit=error?null:gross+(row.adjustments||0)+(row.compensation||0)
  -charges.reduce((sum,key)=>sum+(row[key]||0),0)-tax-cogs;
 return ratios({...row,units,gross,revenue:gross-(row.discount||0),rate,tax,cogs,profit,error,shared:row.shared||{},
  partial:data.partial||fifo.partial,adjusted:fifo.adjusted?.has(code),market:card.market});
}

export function combinedFinance(rows){
 if(!rows.length||rows.some(r=>r.profit==null))return null;
 const sum=k=>rows.reduce((s,r)=>s+(r[k]||0),0);
 return ratios({gross:sum('gross'),units:sum('units'),profit:sum('profit'),cogs:sum('cogs')});
}
