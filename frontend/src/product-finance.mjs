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

export function taxRate(account){
 try{return Number(JSON.parse(localStorage.getItem('isk-digitization-settings-'+account.label))?.taxRate??6)}
 catch{return 6}
}

function periodMetrics(data,wb,rate,cogs){
 if(wb){
  const {values}=wbPeriodMetrics(data.report,{loaded:true,values:{tax_rate:rate}},cogs);
  return {tax:values.tax,profit:values.profit};
 }
 const m=calculateDigitizationPeriodMetrics(data.report,{}, {taxRate:rate},cogs);
 return {tax:m.taxes,profit:m.cleanProfit};
}

// Use the exact period tax from digitization. Cumulative rounding preserves the last kopeck.
function itemTaxes(data,wb,rate){
 const {tax}=periodMetrics(data,wb,rate,0);
 if(!Number.isFinite(tax))throw Error('Проверьте ставку налога.');
 const taxes=new Map();
 const bases=Object.entries(data.rows).sort(([a],[b])=>a.localeCompare(b))
   .map(([id,r])=>[id,(r.gross||0)-(r.discount||0)+(r.compensation||0)-(r.foreign||0)]).filter(([,base])=>base!==0);
 let cumulative=0,previous=0;
 for(const [id,value] of bases){
  cumulative+=value;
  const next=id===bases.at(-1)[0]?kopecks(tax):wb&&tax===0?0:Math.round(cumulative*rate/100);
  taxes.set(id,next-previous);
  previous=next;
 }
 return taxes;
}

export function itemFinance(data,card,index,rules,ozonRate){
 const wb=card.market==='wb',code=String(wb?card.id:card.sku);
 if(!code||code==='undefined')throw Error('Нет SKU для сверки.');
 const report=data.report;
 const lines=wb?report.items.filter(r=>String(r.nmId)===code):report.products.filter(r=>String(r.sku)===code);
 const units=lines.reduce((s,r)=>s+(wb?r.quantity:r.sales_quantity),0);
 const selected=wb?{...report,items:lines}:{...report,products:lines,metrics:{sales_quantity:units}};
 const fifo=priceReport(index.has(code)?new Map([[code,index.get(code)]]):new Map(),card.market,selected,data.costs,rules);
 const rate=wb?data.rate:ozonRate;
 return result(data,card.market,code,units,fifo,rate,itemTaxes(data,wb,rate));
}

function result(data,market,code,units,fifo,rate,taxes){
 const row=data.rows[code]||{};
 const tax=taxes.get(code)??0;
 const gross=row.gross||0;
 const cogs=fifo.error?null:kopecks(fifo.amounts.get(code)??0);
 const unknown=Object.keys(data.unassigned).length>0;
 const error=fifo.error||(unknown?'Часть сумм кабинета не удалось распределить.':'');
 const profit=error?null:gross+(row.adjustments||0)+(row.compensation||0)
  -charges.reduce((sum,key)=>sum+(row[key]||0),0)-tax-cogs;
 return ratios({...row,units,gross,revenue:gross-(row.discount||0),rate,tax,cogs,profit,error,shared:row.shared||{},
  partial:data.partial||fifo.partial,adjusted:fifo.adjusted?.has(code),market});
}

export function combinedFinance(rows){
 if(!rows.length||rows.some(r=>r.profit==null))return null;
 const sum=k=>rows.reduce((s,r)=>s+(r[k]||0),0);
 return ratios({gross:sum('gross'),units:sum('units'),profit:sum('profit'),cogs:sum('cogs')});
}

// One FIFO pass and one tax allocation for the entire cabinet.
// Account profit also includes expenses with no attributable sale.
export function accountFinance(data,market,index,rules,ozonRate){
 const wb=market==='wb',rate=wb?data.rate:ozonRate;
 const {report}=data;
 const fifo=priceReport(index,market,report,data.costs,rules);
 const totals=periodMetrics(data,wb,rate,fifo.total??null);
 if(!fifo.error&&!Number.isFinite(totals.profit))throw Error('Отчёт ещё не готов.');
 const taxes=itemTaxes(data,wb,rate);
 const quantities=new Map();
 for(const line of wb?report.items:report.products){
  const code=String(wb?line.nmId:line.sku);
  quantities.set(code,(quantities.get(code)||0)+(wb?line.quantity:line.sales_quantity));
 }
 const losses=[];
 let incomplete=!!fifo.error,partial=!!(fifo.partial||data.partial);
 for(const [code,units] of quantities){
  if(units<=0)continue;
  // A missing receipt on one listing must not silence alerts for the others.
  let priced=fifo;
  if(fifo.error){
   const selected=wb?{...report,items:[{nmId:code,quantity:units}]}:
    {...report,products:[{sku:code,sales_quantity:units}],metrics:{sales_quantity:units}};
   const single=index.has(code)?new Map([[code,index.get(code)]]):new Map();
   priced=priceReport(single,market,selected,data.costs,rules);
   if(priced.partial)partial=true;
  }
  const item=result(data,market,code,units,priced,rate,taxes);
  if(item.error||!data.rows[code]){incomplete=true;continue}
  if(item.profit<0)losses.push({code,units,profit:item.profit,perUnit:item.perUnit,shared:Object.keys(item.shared).length>0});
 }
 return {profit:fifo.error?null:kopecks(totals.profit),reason:fifo.error,partial,incomplete,losses};
}
