import {useCallback,useEffect,useRef,useState} from 'react';

const mobileQuery='(max-width: 760px)';
const reducedMotion=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function useMobileNavigation(routeKey){
 const dialog=useRef(null),trigger=useRef(null),animation=useRef(null),closing=useRef(false);
 const [open,setOpen]=useState(false);
 const openMenu=useCallback(()=>{
  const element=dialog.current;
  if(!element||!window.matchMedia(mobileQuery).matches)return;
  if(element.open&&!closing.current)return;
  const from=element.open?{transform:getComputedStyle(element).transform,opacity:getComputedStyle(element).opacity}:{transform:'translateX(-100%)',opacity:.65};
  animation.current?.cancel();closing.current=false;
  delete element.dataset.closing;
  if(!element.open)element.showModal();
  setOpen(true);
  if(!reducedMotion()&&element.animate){
   animation.current=element.animate([
    from, {transform:'translateX(0)',opacity:1},
   ],{duration:230,easing:'cubic-bezier(.22,1,.36,1)'});
  }
 },[]);
 const closeMenu=useCallback(({immediate=false}={})=>{
  const element=dialog.current;
  if(!element?.open)return;
  if(closing.current&&!immediate)return;
  const from={transform:getComputedStyle(element).transform,opacity:getComputedStyle(element).opacity};
  animation.current?.cancel();
  if(immediate||reducedMotion()||!element.animate){closing.current=false;element.close();return;}
  closing.current=true;element.dataset.closing='true';
  const current=element.animate([
   from, {transform:'translateX(-100%)',opacity:.65},
  ],{duration:180,easing:'cubic-bezier(.4,0,1,1)',fill:'forwards'});
  animation.current=current;
  current.finished.then(()=>{
   if(animation.current===current&&closing.current)element.close();
  }).catch(()=>{});
 },[]);
 const onClose=useCallback(()=>{
  animation.current?.cancel();animation.current=null;closing.current=false;
  if(dialog.current)delete dialog.current.dataset.closing;
  setOpen(false);trigger.current?.focus({preventScroll:true});
 },[]);
 useEffect(()=>{closeMenu()},[routeKey,closeMenu]);
 useEffect(()=>{
  const mobile=window.matchMedia(mobileQuery);
  let gesture=null;
  const resize=()=>{gesture=null;if(!mobile.matches)closeMenu({immediate:true})};
  const start=event=>{
   gesture=null;
   if(!mobile.matches||event.touches.length!==1)return;
   const element=dialog.current;
   const inMenu=Boolean(element?.open);
   const touch=event.touches[0];
   // Re-check the current hit target after scrolling/compositor updates.
   const target=document.elementFromPoint(touch.clientX,touch.clientY)||event.target;
   if(!inMenu&&document.querySelector('dialog[open], [aria-modal="true"], .digitization-range-popover'))return;
   if(target.closest?.('input,textarea,select,[contenteditable="true"],.table-scroll,.sales-chart-svg,[data-no-menu-swipe]'))return;
   // Reserve only edge gestures on the page; keep horizontal content scrolling.
   const left=touch.clientX<=28,right=touch.clientX>=window.innerWidth-28;
   if(!inMenu&&!left&&!right)return;
   gesture={x:touch.clientX,y:touch.clientY,dx:0,horizontal:false,inMenu,left};
  };
  const move=event=>{
   if(!gesture)return;
   if(event.touches.length!==1){gesture=null;return;}
   const touch=event.touches[0],dx=touch.clientX-gesture.x,dy=touch.clientY-gesture.y;
   if(!gesture.horizontal){
    if(Math.max(Math.abs(dx),Math.abs(dy))<8)return;
    if(Math.abs(dx)<=Math.abs(dy)*1.25){gesture=null;return;}
    gesture.horizontal=true;
   }
   gesture.dx=dx;
   if(event.cancelable)event.preventDefault();
  };
  const end=()=>{
   const current=gesture;gesture=null;
   if(!current?.horizontal)return;
   if(current.inMenu&&current.dx<=-64)closeMenu();
   else if(!current.inMenu&&current.left&&current.dx>=64)openMenu();
  };
  const cancel=()=>{gesture=null};
  mobile.addEventListener('change',resize);
  document.addEventListener('touchstart',start,{capture:true,passive:true});
  document.addEventListener('touchmove',move,{capture:true,passive:false});
  document.addEventListener('touchend',end,{capture:true,passive:true});
  document.addEventListener('touchcancel',cancel,{capture:true,passive:true});
  return()=>{
   mobile.removeEventListener('change',resize);
   document.removeEventListener('touchstart',start,true);
   document.removeEventListener('touchmove',move,true);
   document.removeEventListener('touchend',end,true);
   document.removeEventListener('touchcancel',cancel,true);
   animation.current?.cancel();
  };
 },[openMenu,closeMenu]);
 return {dialog,trigger,open,openMenu,closeMenu,onClose};
}
