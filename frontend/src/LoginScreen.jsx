import {useState} from 'react';
import {ArrowRight,Eye,EyeOff,LayoutDashboard,BarChart3,Warehouse,Calculator,Barcode,Truck} from 'lucide-react';
import BrandMark from './BrandMark';
import './login.css';

const sections=[
 [LayoutDashboard,'Обзор'],[BarChart3,'Оцифровка'],[Warehouse,'Остатки'],
 [Calculator,'Прогноз пополнения'],[Barcode,'Штрихкоды'],[Calculator,'Расчёты'],[Truck,'Поставки'],
];
function SectionIcons({compact=false}){
 return <ul className={'login-section-icons'+(compact?' login-section-icons-compact':'')} aria-label="Разделы ИСК">{sections.map(([Icon,name])=><li key={name}><Icon size={22} strokeWidth={1.6} aria-hidden="true"/><span>{name}</span></li>)}</ul>;
}
function MarketplaceLogos(){
 return <div className="login-marketplace-logos">
  <svg viewBox="0 0 104 44" role="img" aria-label="Wildberries"><rect width="104" height="44" rx="12" fill="#a321b3"/><text x="52" y="30" textAnchor="middle" fill="white" fontFamily="Arial,sans-serif" fontSize="25" fontWeight="700" letterSpacing="-1.5">WB</text></svg>
  <svg viewBox="0 0 104 44" role="img" aria-label="Ozon"><rect width="104" height="44" rx="12" fill="#005bff"/><g fill="none" stroke="white" strokeWidth="3.2"><ellipse cx="25" cy="22" rx="6" ry="8"/><path d="M37 14h12L37 30h12"/><ellipse cx="61" cy="22" rx="6" ry="8"/><path d="M75 30V14l12 16V14"/></g></svg>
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
   <section className="login-story" aria-label="ИСК">
    <div className="login-brand"><BrandMark/><span>ИСК</span></div>
    <SectionIcons/>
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
    <div className="login-mobile-extras"><SectionIcons compact/><MarketplaceLogos/></div>
   </section>
  </div>
 </main>;
}
