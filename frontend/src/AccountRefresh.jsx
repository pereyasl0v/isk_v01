import {RefreshCw} from 'lucide-react';

export default function AccountRefresh({updatedAt,busy,label,onRefresh,spinning=busy}){
 return <div className="header-refresh">
  <div className="account-update-status"><span>{updatedAt?'Состояние обновлено':'Данные ещё не загружены'}</span>
   {updatedAt&&<time dateTime={updatedAt}>{new Date(updatedAt).toLocaleString('ru-RU',{
    timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'medium',
   }).replace(',',' ·')}</time>}
  </div>
  <button className="primary" type="button" disabled={busy} onClick={onRefresh}>
   <RefreshCw size={16} className={spinning?'animate-spin':''}/>{label||(busy?'Обновляем…':'Обновить')}
  </button>
 </div>;
}
