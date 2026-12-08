export default function OverviewHeader({marketplace,period,updatedAt,note,actions}){
 const status=[period?.from&&period?.to?`Данные за ${period.from} — ${period.to}`:null,
  updatedAt?`обновлено ${new Date(updatedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})}`:null].filter(Boolean).join(' · ');
 return <div className="overview-heading marketplace-overview-heading">
  <div>
   <h1>Обзор кабинета</h1>
   {marketplace&&<p className="muted mt-2">Продажи и остатки {marketplace}</p>}
   {status&&<p className="muted overview-data-status">{status}</p>}
   {note&&<p className="muted overview-data-status">{note}</p>}
  </div>
  {actions&&<div className="marketplace-actions">{actions}</div>}
 </div>;
}
