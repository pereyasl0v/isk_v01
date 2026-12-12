// Daily report totals are already stored in SQLite. No additional WB requests.
// Counts refer to reports with a non-zero component, not raw transaction rows.
const cents=value=>value!=null&&value!==''&&Number.isFinite(Number(value))?Math.round(Number(value)*100):null;
const categories=[
 ['realization','Удержания из реализации',r=>r.for_pay!=null&&r.sales!=null?r.for_pay-r.sales:null],
 ['delivery','Логистика',r=>r.delivery==null?null:-r.delivery],
 ['storage','Хранение',r=>r.storage==null?null:-r.storage],
 ['processing','Обработка товара',r=>r.processing==null?null:-r.processing],
 ['other','Прочие удержания и корректировки',r=>['for_pay','payable','delivery','storage','processing'].every(key=>r[key]!=null)?r.payable-r.for_pay+r.delivery+r.storage+r.processing:null],
];

export function wbFinanceOperations(reports=[]){
 const unique=new Map(reports.map((report,index)=>[report.id==null?'row:'+index:String(report.id),report]));
 return categories.map(([key,name,amount])=>{
  let total=0,count=0;
  for(const report of unique.values()){
   const values=Object.fromEntries(['sales','for_pay','delivery','storage','processing','payable'].map(key=>[key,cents(report[key])]));
   const value=amount(values);
   if(value!=null&&value!==0){total+=value;count++}
  }
  return {key,name,count,amount:total/100};
 }).filter(row=>row.count>0).sort((a,b)=>Math.abs(b.amount)-Math.abs(a.amount)||a.name.localeCompare(b.name,'ru'));
}
