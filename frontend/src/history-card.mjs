export function shortOrderNumber(value,compact=false){
 const text=String(value??'');
 if(!text)return '—';
 // WB SRIDs often share the technical suffix .0.0; show hash digits instead.
 const meaningful=text.replace(/\.\d+\.\d+$/,'');
 return text.length>10?(compact?'…'+meaningful.slice(-5):text.slice(0,4)+'…'+meaningful.slice(-4)):text;
}
export function historyDateParts(value){
 const text=String(value||'');
 const instant=new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)?text:text+'+03:00');
 if(Number.isNaN(instant.getTime()))return {date:'—',time:'—'};
 return {date:new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit'}).format(instant),
  time:new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(instant)};
}
export async function copyOrderNumber(value){
 const text=String(value??'');
 if(!text)throw new Error('Номер отсутствует');
 try{await navigator.clipboard.writeText(text);return}catch{}
 const input=document.createElement('textarea');input.value=text;input.readOnly=true;
 input.style.cssText='position:fixed;left:-9999px;top:0;opacity:0';
 const focused=document.activeElement;document.body.append(input);
 try{input.select();input.setSelectionRange(0,text.length);if(!document.execCommand('copy'))throw new Error('Копирование недоступно')}
 finally{input.remove();focused?.focus?.({preventScroll:true})}
}
