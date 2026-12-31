export const wbOrderStatuses=[
 {key:'ordered',label:'Заказано',color:'#268bc1'},
 {key:'sold',label:'Выкуплено',color:'#26865a'},
 {key:'returned',label:'Возвращено',color:'#d99a31'},
 {key:'cancelled',label:'Отменено',color:'#dc7065'},
];
export const wbOrderStatusLabel=status=>({ordered:'Заказан',sold:'Выкуплен',returned:'Возвращён',cancelled:'Отменён'}[status]||'Статус неизвестен');
export const wbOrderDate=value=>{
 const text=String(value||'');
 const date=new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)?text:text+'+03:00');
 return Number.isNaN(date.getTime())?'—':date.toLocaleString('ru-RU',{timeZone:'Europe/Moscow'});
};
export const wbHistorySummary={types:wbOrderStatuses,classify:row=>row.status,previewCount:4};

export function wbOrderHistory(activity,range,sku='all',names={}){
 const sales=new Map((activity?.history_sales||[]).map(row=>[row.order_id,row]));
 return (activity?.history_orders||[]).filter(row=>row.date.slice(0,10)>=range.from&&row.date.slice(0,10)<=range.to&&(sku==='all'||row.sku===sku))
  .map(row=>{
   const status=row.source==='order_feed'&&row.status?row.status:row.cancelled?'cancelled':sales.get(row.id)?.status||'ordered';
   const name=names?.[row.sku]||row.article||row.sku;
   const details=row.size&&row.size!=='0'?`размер ${row.size}`:'';
   return {...row,scheme:row.model||'unknown',status,event_date:row.date,warehouse_name:row.warehouse,
    items:name+(details?` (${details})`:'')+(Number(row.quantity)>1?' × '+row.quantity:''),units:row.quantity,
    products:[{sku:row.sku,quantity:row.quantity}]};
  }).sort((a,b)=>b.event_date.localeCompare(a.event_date)||a.id.localeCompare(b.id));
}
