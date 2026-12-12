import {getDigitizationPeriod} from './digitization-period.mjs';
import {wbOverviewPeriod} from './wb-overview-period.mjs';
const moscowToday=now=>getDigitizationPeriod(1,now,true).to;
const shift=(day,days)=>new Date(Date.parse(day+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
const iso=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
export function wbPlanningDefaultPeriod(activity,now=new Date()){
 if(!iso(activity?.start)||!iso(activity?.end)||activity.start>activity.end)return wbOverviewPeriod(14,now);
 const to=activity.end<moscowToday(now)?activity.end:moscowToday(now);
 const from=shift(to,-13);
 return {from:activity.start>from?activity.start:from,to};
}
export function wbPlanningCoverage(activity,period,now=new Date()){
 const valid=iso(period.from)&&iso(period.to)&&period.from<=period.to&&period.to<=moscowToday(now)&&period.from>=wbOverviewPeriod(90,now).from
  &&(Date.parse(period.to)-Date.parse(period.from))/86400000<90;
 if(!valid)return {valid:false,days:0,missing:[],complete:false};
 const days=(Date.parse(period.to)-Date.parse(period.from))/86400000+1;
 const saved=new Set((activity?.days||[]).map(row=>row.date));
 const missing=Array.from({length:days},(_,i)=>shift(period.from,i)).filter(day=>!saved.has(day));
 const sliceable=Array.isArray(activity?.demand_by_day)||Array.isArray(activity?.history_orders)
  ||(period.from===activity?.start&&period.to===activity?.end&&Array.isArray(activity?.demand));
 return {valid:true,days,missing,complete:missing.length===0&&sliceable};
}
export function wbPlanningMissingDays(activity,{from,to}){
 const saved=new Set((activity?.days||[]).map(row=>row.date));
 const days=Math.max(0,Math.min(62,(Date.parse(to)-Date.parse(from))/86400000+1));
 return Array.from({length:days},(_,i)=>shift(from,i)).filter(day=>!saved.has(day));
}
export function wbPlanningForecast(stocks,activity,period,now=new Date()){
 const coverage=wbPlanningCoverage(activity,period,now);
 if(!stocks||!coverage.complete)return [];
 const balances=new Map(),demand=new Map(),keys=new Map();
 const add=(map,nmId,model,count)=>{
  if(!['FBW','FBS'].includes(model)||!Number.isFinite(count))return;
  const key=String(nmId)+':'+model;keys.set(key,{nmId:String(nmId),model});map.set(key,(map.get(key)||0)+count);
 };
 for(const row of stocks.rows||[])add(balances,row.nmId,row.model,row.quantity);
 if(Array.isArray(activity.demand_by_day)){
  for(const row of activity.demand_by_day)if(period.from<=row.date&&row.date<=period.to)add(demand,row.nmId,row.model,row.orders);
 }else if(Array.isArray(activity.history_orders)){
  const unique=new Map(activity.history_orders.map(row=>[row.id,row]));
  for(const row of unique.values())if(period.from<=row.date.slice(0,10)&&row.date.slice(0,10)<=period.to&&!row.cancelled)add(demand,row.sku,row.model,1);
 }else{
  for(const row of activity.demand||[])add(demand,row.nmId,row.model,row.orders);
 }
 return [...keys].map(([key,row])=>({...row,stock:balances.has(key)?balances.get(key):null,orders:demand.get(key)||0}));
}
export function wbPlanningSyncPeriod(activity,period,now=new Date()){
 const fallback=wbOverviewPeriod(14,now),oldest=wbOverviewPeriod(90,now).from;
 const choices=[fallback.from,period.from,activity?.start].filter(iso);
 const earliest=choices.sort()[0]||fallback.from;
 return {from:earliest<oldest?oldest:earliest,to:moscowToday(now)};
}
