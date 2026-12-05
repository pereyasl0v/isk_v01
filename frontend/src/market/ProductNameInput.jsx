import {useId, useState} from 'react';

export default function ProductNameInput({value, onChange, names}) {
 const id=useId();
 const [open,setOpen]=useState(false);
 const [active,setActive]=useState(0);
 const query=value.trim().toLocaleLowerCase('ru-RU');
 const matches=query ? names.filter(name=>name.toLocaleLowerCase('ru-RU').startsWith(query) &&
  name.toLocaleLowerCase('ru-RU')!==query).slice(0,8) : [];
 const visible=open&&matches.length>0;
 const index=Math.min(active,Math.max(0,matches.length-1));
 function choose(name) {
  onChange(name);
  setOpen(false);
  setActive(0);
 }
 return <div className="mc-field mc-product-name-field">
  <label htmlFor={id}>Наименование товара</label>
  <input id={id} type="text" role="combobox" aria-autocomplete="list" aria-expanded={visible}
   aria-controls={visible?id+'-list':undefined} aria-activedescendant={visible?id+'-option-'+index:undefined}
   aria-describedby={visible?id+'-help':undefined} autoComplete="off" maxLength={300}
   placeholder="Например, Щипцы СВП" value={value}
   onFocus={()=>setOpen(true)} onBlur={()=>setOpen(false)}
   onChange={event=>{onChange(event.target.value);setOpen(true);setActive(0);}}
   onKeyDown={event=>{
    if(event.nativeEvent.isComposing)return;
    if(event.key==='Escape'){event.preventDefault();setOpen(false);return;}
    if((event.key==='ArrowDown'||event.key==='ArrowUp')&&matches.length){
     event.preventDefault();
     setOpen(true);
     setActive((index+(event.key==='ArrowDown'?1:-1)+matches.length)%matches.length);
     return;
    }
    if(event.key==='Tab'&&event.shiftKey)return;
    if(visible&&['Enter','Tab',' '].includes(event.key)){
     if(event.key!=='Tab')event.preventDefault();
     choose(matches[index]);
    }
   }}/>
  {visible&&<div className="mc-name-suggestions">
   <ul id={id+'-list'} role="listbox" aria-label="Ранее введённые товары">
    {matches.map((name,i)=><li id={id+'-option-'+i} key={name} role="option" aria-selected={i===index}
     onPointerDown={event=>event.preventDefault()} onClick={()=>choose(name)}>{name}</li>)}
   </ul>
   <p id={id+'-help'}>Пробел или Tab — выбрать · Esc — продолжить ввод</p>
  </div>}
 </div>;
}
