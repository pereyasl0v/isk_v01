export const categories={packaging:'Упаковка',content:'Дизайн и контент',promotion:'Продвижение',services:'Услуги',other:'Прочее'};
export const marketplaces={common:'Общие',ozon:'Ozon',wb:'Wildberries'};
export const scopes={business:'Весь бизнес',product:'Товар',shipment:'Поставка'};
export const moscowToday=(now=new Date())=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(now);
export function amountInCents(value){
 const text=String(value).trim().replace(/\s/g,'').replace(',','.');
 if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(text))return null;
 const [whole,fraction='']=text.split('.');const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 return cents>0?cents:null;
}
function originalSamples(today){
 const month=today.slice(0,7),day=Number(today.slice(8));
 const at=n=>`${month}-${String(Math.min(day,n)).padStart(2,'0')}`;
 return [
  {id:'sample-design',date:at(8),title:'Дизайн карточки товара',cents:300000,category:'content',marketplace:'common',scope:'product',target:'Заколка «Лисий взгляд»',comment:'Новая обложка и 5 слайдов инфографики.'},
  {id:'sample-boxes',date:at(7),title:'Картонные коробки',cents:240000,category:'packaging',marketplace:'common',scope:'business',target:'',comment:'Закупка упаковки для следующих поставок.'},
  {id:'sample-photo',date:at(6),title:'Предметная фотосъёмка',cents:450000,category:'content',marketplace:'wb',scope:'product',target:'Шпилькосъёмник',comment:'Съёмка товара для карточки Wildberries.'},
  {id:'sample-labels',date:at(5),title:'Печать этикеток',cents:65000,category:'packaging',marketplace:'ozon',scope:'shipment',target:'8 контейнер',comment:'Пример дополнительного расхода по поставке.'},
  {id:'sample-service',date:at(3),title:'Бухгалтерская консультация',cents:150000,category:'services',marketplace:'common',scope:'business',target:'',comment:''},
 ];
}
// The sample release shipped on 2026-12-08. Strict comparison preserves any
// record the user edited, including its date, as well as all custom IDs.
export function removeOriginalSamples(rows){
 const examples=new Map(originalSamples('2026-12-08').map(row=>[row.id,row]));
 return rows.filter(row=>{
  const sample=examples.get(row.id);
  return !sample||Object.keys(row).length!==Object.keys(sample).length
   ||Object.keys(sample).some(key=>row[key]!==sample[key]);
 });
}
export function matchesExpense(row,filters){
 const query=filters.query.trim().toLocaleLowerCase('ru-RU');
 return (!filters.from||row.date>=filters.from)&&(!filters.to||row.date<=filters.to)
  &&(filters.category==='all'||row.category===filters.category)
  &&(filters.marketplace==='all'||row.marketplace===filters.marketplace)
  &&(filters.scope==='all'||row.scope===filters.scope)
  &&(!query||[row.title,row.target,row.comment].join(' ').toLocaleLowerCase('ru-RU').includes(query));
}
export function validExpense(row){
 return row&&typeof row.id==='string'&&typeof row.title==='string'&&row.title.trim()
  &&/^\d{4}-\d{2}-\d{2}$/.test(row.date)&&Number.isSafeInteger(row.cents)&&row.cents>0
  &&Object.hasOwn(categories,row.category)&&Object.hasOwn(marketplaces,row.marketplace)&&Object.hasOwn(scopes,row.scope)
  &&typeof row.target==='string'&&typeof row.comment==='string';
}
export function expenseTotals(rows){
 const totals={total:0,business:0,product:0,shipment:0,categories:{}};
 for(const row of rows){totals.total+=row.cents;totals[row.scope]+=row.cents;totals.categories[row.category]=(totals.categories[row.category]||0)+row.cents;}
 return totals;
}
