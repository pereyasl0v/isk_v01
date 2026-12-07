import {useEffect,useState} from 'react';
import {ArrowRight,BarChart3,Calculator,ChartNoAxesCombined,Eye,EyeOff,LayoutDashboard,LockKeyhole,Truck,UserRound,Warehouse} from 'lucide-react';
import BrandMark from './BrandMark';
import './login.css';

const features=[
 [LayoutDashboard,'Обзор','Ключевые показатели и аналитика'],
 [BarChart3,'Оцифровка','Доходы, расходы и себестоимость'],
 [Warehouse,'Остатки','Товары и запасы на складах'],
 [Calculator,'Расчёты','Планирование стоимости закупки'],
 [Truck,'Поставки','От закупки до прибытия товара'],
 [ChartNoAxesCombined,'Продажи','Заказы, выкупы и динамика спроса'],
];

export default function LoginScreen({onSuccess,api}){
 const [username,setUsername]=useState(''),[password,setPassword]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[initialized,setInitialized]=useState(null);
 const [visible,setVisible]=useState(false);
 useEffect(()=>{let active=true;api('/auth/status').then(x=>{if(active)setInitialized(x.initialized)}).catch(()=>{});return()=>{active=false}},[api]);
 async function submit(event){
  event.preventDefault();if(busy)return;setBusy(true);setError('');
  try{await api('/auth/login',{username:username.trim(),password});setPassword('');await onSuccess()}
  catch(err){setError(err.message)}finally{setBusy(false)}
 }
 return <main className="login-page">
  <div className="login-ribbon" aria-hidden="true"><BrandMark/></div>
  <div className="login-layout">
   <section className="login-card" aria-labelledby="login-title">
    <div className="login-brand" aria-label="ИСК — Интеллектуальная система контроля"><BrandMark/><span>ИСК</span></div>
    <div className="login-heading"><h1 id="login-title">Вход в систему</h1><p>Ваш товарный бизнес.<br className="login-mobile-break"/> В одном пространстве.</p></div>
    <form onSubmit={submit} aria-busy={busy}>
     <div className="login-fields">
      <label className="login-field" htmlFor="login-username">Логин
       <span className="login-input"><UserRound size={20} aria-hidden="true"/><input id="login-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required minLength={3} maxLength={32} placeholder="Введите логин" value={username} onChange={event=>setUsername(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error?'login-error':undefined}/></span>
      </label>
      <label className="login-field" htmlFor="login-password">Пароль
       <span className="login-input"><LockKeyhole size={20} aria-hidden="true"/><input id="login-password" name="password" type={visible?'text':'password'} autoComplete="current-password" required minLength={12} placeholder="Введите пароль" value={password} onChange={event=>setPassword(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error?'login-error':undefined}/><button type="button" className="login-password-toggle" aria-label={visible?'Скрыть пароль':'Показать пароль'} aria-pressed={visible} onClick={()=>setVisible(value=>!value)}>{visible?<EyeOff size={20}/>:<Eye size={20}/>}</button></span>
      </label>
     </div>
     {error&&<div className="login-message login-error" id="login-error" role="alert">{error}</div>}
     <button className="login-submit" disabled={busy} type="submit"><span>{busy?'Входим…':'Войти'}</span><ArrowRight size={22} aria-hidden="true"/></button>
     {initialized===false&&<div className="login-message" role="status">Первый администратор ещё не создан. На сервере выполните: <code>docker compose exec isk python -m backend.admin create-admin --username admin</code></div>}
    </form>
    <details className="login-help"><summary>Забыли пароль?</summary><p>Обратитесь к администратору ИСК, чтобы восстановить доступ к вашей учётной записи.</p></details>
    <div className="login-caption"><span/>Интеллектуальная система контроля</div>
   </section>
   <aside className="login-features" aria-labelledby="login-features-title">
    <h2 id="login-features-title">Возможности ИСК</h2><p className="login-features-intro">Единая система для управления<br className="login-desktop-break"/> торговлей на маркетплейсах.</p>
    <ul className="login-feature-list">{features.map(([Icon,title,description])=><li key={title}><Icon size={25} strokeWidth={1.7} aria-hidden="true"/><div><h3>{title}</h3><p>{description}</p></div></li>)}</ul>
    <div className="login-integrations"><h3>Интеграции</h3><p>Два маркетплейса. Один рабочий процесс.</p><div className="login-marketplaces"><div><span className="login-market-icon login-wb" aria-hidden="true">wb</span><strong>Wildberries</strong></div><div><span className="login-market-icon login-ozon" aria-hidden="true">oz</span><strong>Ozon</strong></div></div></div>
   </aside>
  </div>
 </main>;
}
