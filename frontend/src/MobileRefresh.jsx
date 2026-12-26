import {useEffect, useRef, useState} from 'react';
import {bindPullRefresh} from './pull-refresh.mjs';

export default function MobileRefresh({root, busy, refreshing, onRefresh, route}) {
 const [progress,setProgress]=useState(0);
 const action=useRef(onRefresh);
 action.current=onRefresh;
 useEffect(()=>{
  document.documentElement.classList.add('account-pull-enabled');
  return ()=>document.documentElement.classList.remove('account-pull-enabled');
 },[]);
 useEffect(()=>{
  if(busy || !root.current)return;
  return bindPullRefresh(root.current,setProgress,()=>action.current());
 },[busy,route,root]);
 if(!refreshing&&!progress)return null;
 const amount=refreshing?1:progress;
 return <div className="account-pull" role="status"
   aria-label={refreshing?'Обновляем данные':progress===1?'Отпустите для обновления':'Потяните вниз для обновления'}
   style={{opacity:Math.min(1,amount*2),transform:'translate(-50%, '+Math.round((amount-1)*48)+'px)'}}>
  <svg width="26" height="26" viewBox="0 0 32 32" fill="none" aria-hidden="true"
    className={refreshing?'animate-spin':''}>
   <circle cx="16" cy="16" r="13" stroke="#dcece5" strokeWidth="3"/>
   <circle cx="16" cy="16" r="13" stroke="currentColor" strokeWidth="3" strokeLinecap="round"
     pathLength="100" strokeDasharray={(refreshing?72:amount*100)+' 100'} transform="rotate(-90 16 16)"/>
  </svg>
 </div>;
}
