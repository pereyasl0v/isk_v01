import {useState} from 'react';
import {ArrowRight,Eye,EyeOff,LayoutDashboard,BarChart3,Warehouse,Calculator,Barcode,Truck} from 'lucide-react';
import BrandMark from './BrandMark';
import wbLogo from './assets/marketplaces/wildberries.ico';
import ozonLogo from './assets/marketplaces/ozon.svg';
import './login.css';

const capabilities=[
 [LayoutDashboard,'Обзор','Продажи и показатели кабинета'],
 [BarChart3,'Оцифровка','Выручка, расходы и прибыль'],
 [Warehouse,'Остатки','Запасы на складах маркетплейсов'],
 [Calculator,'Прогноз пополнения','Потребность в новых поставках'],
 [Barcode,'Штрихкоды','Штрихкоды для ваших товаров'],
 [Calculator,'Расчёты','Предварительная себестоимость'],
 [Truck,'Поставки','Товары, сроки и документы поставок'],
];
function Capabilities(){
 return <ul className="login-capabilities">{capabilities.map(([Icon,name,description])=><li key={name}><span className="login-capability-icon"><Icon size={22} strokeWidth={1.6} aria-hidden="true"/></span><div><h3>{name}</h3><p>{description}</p></div></li>)}</ul>;
}
function MarketplaceLogos(){
 return <div className="login-marketplace-logos" aria-label="Маркетплейсы">
  <div><img src={wbLogo} alt="" width="32" height="32"/><span>Wildberries</span></div>
  <div><img src={ozonLogo} alt="Ozon" className="login-ozon-wordmark" width="92" height="32"/></div>
 </div>;
}

export default function LoginScreen({onSuccess,api}){
 const [username,setUsername]=useState(''),[password,setPassword]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [visible,setVisible]=useState(false);
 async function submit(event){
  event.preventDefault();if(busy)return;setBusy(true);setError('');
  try{await api('/auth/login',{username:username.trim(),password});setPassword('');await onSuccess()}
  catch(err){setError(err.message)}finally{setBusy(false)}
 }
 return <main className="login-page">
  <div className="login-layout">
   <section className="login-story" aria-labelledby="login-capabilities-title">
    <div className="login-brand"><BrandMark/><span>ИСК</span></div>
    <h2 className="login-capabilities-title" id="login-capabilities-title">Возможности ИСК</h2>
    <Capabilities/>
    <MarketplaceLogos/>
   </section>
   <section className="login-card" aria-labelledby="login-title">
    <div className="login-mobile-brand"><BrandMark/><span>ИСК</span></div>
    <div className="login-form-area">
     <div className="login-heading"><h1 id="login-title">Вход</h1></div>
     <form onSubmit={submit} aria-busy={busy}>
      <div className="login-fields">
       <label className="login-field" htmlFor="login-username">Логин<input id="login-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required minLength={3} maxLength={32} value={username} onChange={event=>setUsername(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error?'login-error':undefined}/></label>
       <label className="login-field" htmlFor="login-password">Пароль<span className="login-password-input"><input id="login-password" name="password" type={visible?'text':'password'} autoComplete="current-password" required minLength={12} value={password} onChange={event=>setPassword(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error?'login-error':undefined}/><button type="button" className="login-password-toggle" aria-label={visible?'Скрыть пароль':'Показать пароль'} aria-pressed={visible} onClick={()=>setVisible(value=>!value)}>{visible?<EyeOff size={19}/>:<Eye size={19}/>}</button></span></label>
      </div>
      {error&&<div className="login-message login-error" id="login-error" role="alert">{error}</div>}
      <button className="login-submit" disabled={busy} type="submit"><span>{busy?'Входим…':'Войти'}</span><ArrowRight size={20} aria-hidden="true"/></button>
     </form>
    </div>
   </section>
  </div>
 </main>;
}
