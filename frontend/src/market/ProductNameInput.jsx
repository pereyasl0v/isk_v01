import {useEffect, useId, useRef, useState} from 'react';
import {suggestions} from './product-names.mjs';

const codes = item => [item.article, ...item.markets].filter(Boolean).join(' · ');

export default function ProductNameInput({value, catalogId, onChange, names}) {
 const id=useId();
 const field=useRef(null);
 const [query,setQuery]=useState(null);
 const [open,setOpen]=useState(false);
 const [active,setActive]=useState(-1);
 const {matches,selected,exact}=suggestions(names,query ?? value,catalogId);
 const visible=open&&matches.length>0;
 useEffect(()=>{
  if(visible && field.current.getBoundingClientRect().bottom+140>window.innerHeight)
   field.current.scrollIntoView({block:'center'});
 },[visible]);
 const index=active<matches.length?active:-1;
 const badge=selected?'Выбрано в ИСК':exact?.id?'Есть в ИСК':exact?'В архиве':'';
 useEffect(()=>{
  if(visible && index>=0)document.getElementById(id+'-option-'+index)?.scrollIntoView({block:'nearest'});
 },[visible,index,id]);
 function choose(item) {
  setQuery(null);
  onChange(item.name,item.id);
  setOpen(false);
  setActive(-1);
 }
 return <div className="mc-field mc-product-name-field" data-match={badge?(selected||exact?.id?'catalog':'archive'):undefined}>
  <label htmlFor={id}>Наименование товара {badge&&<small title={selected?.name||exact.name}>{badge}</small>}</label>
  <input ref={field} id={id} type="text" role="combobox" aria-autocomplete="list" aria-expanded={visible}
   aria-controls={visible?id+'-list':undefined} aria-activedescendant={visible&&index>=0?id+'-option-'+index:undefined}
   autoComplete="off" maxLength={300}
   placeholder="Например, Щипцы СВП" value={query ?? selected?.name ?? value}
   onFocus={e=>{if(catalogId)e.target.select();setOpen(true);setActive(-1)}} onBlur={()=>{setOpen(false);setQuery(null)}}
   onChange={event=>{if(catalogId)setQuery(event.target.value);else onChange(event.target.value);setOpen(true);setActive(-1);}}
   onKeyDown={event=>{
    if(event.nativeEvent.isComposing)return;
    if(event.key==='Escape'){event.preventDefault();setQuery(null);setOpen(false);return;}
    if((event.key==='ArrowDown'||event.key==='ArrowUp')&&matches.length){
     event.preventDefault();
     setOpen(true);
     setActive(event.key==='ArrowDown'?(index+1)%matches.length:index<=0?matches.length-1:index-1);
     return;
    }
    if(visible&&index>=0&&(event.key==='Enter'||(event.key==='Tab'&&!event.shiftKey))){
     if(event.key==='Enter')event.preventDefault();
     choose(matches[index]);
    }
   }}/>
  {catalogId&&<button type="button" className="mc-clear-selection" title="Сменить товар"
   aria-label="Сменить товар" onPointerDown={e=>e.preventDefault()}
   onClick={()=>{onChange("");setQuery(null);setActive(-1);field.current.focus()}}>×</button>}
  {visible&&<div className="mc-name-suggestions">
   <ul id={id+'-list'} role="listbox" aria-label="Товары ИСК и архив расчётов">
    {matches.map((item,i)=><li id={id+'-option-'+i} key={item.id||'history:'+item.name} role="option" aria-selected={i===index}
     onPointerDown={event=>event.preventDefault()} onClick={()=>choose(item)}>
      <span>{item.name}{item.id&&codes(item)&&<small>{codes(item)}</small>}</span>
      <small>{item.id?'ИСК':'Архив'}</small>
    </li>)}
   </ul>
  </div>}
 </div>;
}

export function MatchDialog({matches, cancel, confirm}) {
 const ref=useRef(null);
 const [choices,choose]=useState(new Map());
 useEffect(()=>{
  const dialog=ref.current;
  dialog.showModal();
  return ()=>dialog.close();
 },[]);
 return <dialog className="mc-match" ref={ref} aria-labelledby="match-title" onCancel={cancel}>
  <h2 id="match-title">Похожие товары в ИСК</h2>
  <div className="mc-match-list">
   {matches.map(line=><fieldset key={line.id}>
    <legend>{line.name}</legend>
    {[...line.candidates,...(line.allowNew?[{id:'new',name:'Создать отдельный товар'}]:[])].map(item=>
     <label key={item.id}>
      <input type="radio" name={'match-'+line.id} checked={choices.get(line.id)===item.id}
       onChange={()=>choose(prev=>new Map(prev).set(line.id,item.id))}/>
      <span>{item.name}{item.id!=='new'&&<small>{[item.id===line.previous?'Текущая связь':'', codes(item)].filter(Boolean).join(' · ')}</small>}</span>
     </label>)}
   </fieldset>)}
  </div>
  <footer>
   <button className="mc-button mc-button-light" type="button" onClick={cancel}>Отмена</button>
   <button className="mc-button mc-button-primary" type="button" disabled={choices.size!==matches.length}
    onClick={()=>confirm(choices)}>Сохранить поставку</button>
  </footer>
 </dialog>;
}
