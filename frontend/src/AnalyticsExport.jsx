import {useState} from 'react';
import {DatabaseBackup,Download} from 'lucide-react';

export default function AnalyticsExport({accountId,context={},getContext}){
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 async function download(){
  if(busy||!accountId)return;
  setBusy(true);setError('');
  try{
   const response=await fetch('/api/accounts/'+encodeURIComponent(accountId)+'/analytics-export',{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Local-App':'fbo'},body:JSON.stringify(getContext?getContext():context),
   });
   if(!response.ok){const data=await response.json().catch(()=>({}));throw Error(data.detail||'Не удалось выгрузить данные.')}
   const blob=await response.blob();
   const url=URL.createObjectURL(blob);
   const link=document.createElement('a');link.href=url;
   link.download=response.headers.get('Content-Disposition')?.match(/filename="?([^";]+)"?/)?.[1]||'isk-analytics.zip';
   document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 return <section className="panel digitization-export">
  <div><h3><DatabaseBackup size={19}/>Данные для сверки</h3><p className="muted">Данные выбранного кабинета за период в оцифровке. ZIP с базой SQLite и данными JSON.</p></div>
  <button type="button" className="primary" disabled={busy||!accountId} onClick={download}><Download size={17}/>{busy?'Формируем архив…':'Выгрузить дамп базы'}</button>
  {error&&<p className="notice" role="alert">{error}</p>}
 </section>;
}
