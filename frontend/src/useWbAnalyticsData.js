import {useEffect,useRef,useState} from 'react';
import {statePollDelay} from './state-polling.mjs';

// A single account controller feeds both the header and marketplace pages.
export default function useWbAnalyticsData(accountId,api){
 const [snapshot,setSnapshot]=useState(null),[pending,setPending]=useState(null),[failure,setFailure]=useState(null);
 const current=useRef(accountId);current.current=accountId;
 const flight=useRef(null),readVersion=useRef(0),requested=useRef(null);
 useEffect(()=>{
  if(!accountId)return;
  let active=true,timer,inFlight=false;
  async function load(){
   if(inFlight)return;inFlight=true;clearTimeout(timer);let running=false;const version=++readVersion.current;
   try{
    const data=await api('/wb/accounts/'+accountId+'/analytics');
    if(!active||version!==readVersion.current)return;
    running=Boolean(data.job.running);setSnapshot({accountId,data});setFailure(null);
   }catch(error){if(active&&version===readVersion.current)setFailure({accountId,message:error.message})}
   finally{inFlight=false;if(active)timer=setTimeout(load,statePollDelay(running,!document.hidden))}
  }
  const visible=()=>{if(!document.hidden)load()};
  document.addEventListener('visibilitychange',visible);load();
  return()=>{active=false;clearTimeout(timer);document.removeEventListener('visibilitychange',visible)};
 },[accountId,api,pending]);
 async function sync(kind,dates={},refreshIfStale=false){
  const id=accountId;if(!id||flight.current===id)return {started:false};
  if(['activity','account'].includes(kind)&&dates.from&&(!requested.current||requested.current.accountId!==id||dates.from<requested.current.from))requested.current={accountId:id,from:dates.from};
  flight.current=id;setPending(id);setFailure(null);
  try{
   const body=kind==='stocks'?{section:kind}:{section:kind,date_from:dates.from,date_to:dates.to,refresh_if_stale:refreshIfStale};
   const result=await api('/wb/accounts/'+id+'/analytics/sync',body);
   if(current.current!==id)return result;
   const version=++readVersion.current;
   const data=await api('/wb/accounts/'+id+'/analytics');
   if(current.current===id&&version===readVersion.current)setSnapshot({accountId:id,data});
   return result;
  }catch(error){if(current.current!==id)return {started:false};setFailure({accountId:id,message:error.message});throw error}
  finally{if(flight.current===id)flight.current=null;setPending(value=>value===id?null:value)}
 }
 return {data:snapshot?.accountId===accountId?snapshot.data:null,
  requestedFrom:requested.current?.accountId===accountId?requested.current.from:null,
  busy:pending===accountId&&Boolean(accountId),error:failure?.accountId===accountId?failure.message:'',sync};
}
