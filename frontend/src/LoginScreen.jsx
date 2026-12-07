import {useEffect,useState} from 'react';
import {ArrowRight,Eye,EyeOff,LockKeyhole} from 'lucide-react';
import BrandMark from './BrandMark';
import LoginArtwork from './LoginArtwork';
import './login.css';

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
  <div className="login-layout">
   <section className="login-story" aria-labelledby="login-story-title">
    <div className="login-brand"><BrandMark/><span>ИСК</span><span className="login-brand-caption">Система управления<br/>торговлей</span></div>
    <div className="login-story-copy"><span className="login-eyebrow">ВАШ БИЗНЕС В ФОКУСЕ</span><h2 id="login-story-title">Меньше рутины.<br/><span>Больше ясности.</span></h2><p>Продажи, запасы и себестоимость —<br className="login-wide-break"/> чтобы видеть главное и принимать решения.</p></div>
    <LoginArtwork/>
    <div className="login-story-bottom"><div className="login-marketplaces"><span className="login-market-label">Ozon</span><span className="login-market-plus" aria-hidden="true">+</span><span className="login-market-label">Wildberries</span></div><span className="login-story-note">Одно рабочее пространство</span></div>
   </section>
   <section className="login-card" aria-labelledby="login-title">
    <div className="login-mobile-brand"><BrandMark/><span>ИСК</span></div>
    <div className="login-card-top"><span className="login-card-kicker">ЛИЧНЫЙ КАБИНЕТ</span><LockKeyhole size={17} strokeWidth={1.6} aria-hidden="true"/></div>
    <div className="login-form-area">
     <div className="login-heading"><h1 id="login-title">С возвращением.</h1><p>Войдите, чтобы продолжить работу.</p></div>
     <form onSubmit={submit} aria-busy={busy}>
      <div className="login-fields">
       <label className="login-field" htmlFor="login-username">Логин<input id="login-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required minLength={3} maxLength={32} placeholder="Ваш логин" value={username} onChange={event=>setUsername(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error?'login-error':undefined}/></label>
       <label className="login-field" htmlFor="login-password">Пароль<span className="login-password-input"><input id="login-password" name="password" type={visible?'text':'password'} autoComplete="current-password" required minLength={12} placeholder="Ваш пароль" value={password} onChange={event=>setPassword(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error?'login-error':undefined}/><button type="button" className="login-password-toggle" aria-label={visible?'Скрыть пароль':'Показать пароль'} aria-pressed={visible} onClick={()=>setVisible(value=>!value)}>{visible?<EyeOff size={19}/>:<Eye size={19}/>}</button></span></label>
      </div>
      {error&&<div className="login-message login-error" id="login-error" role="alert">{error}</div>}
      <button className="login-submit" disabled={busy} type="submit"><span>{busy?'Входим…':'Войти'}</span><ArrowRight size={20} aria-hidden="true"/></button>
      {initialized===false&&<div className="login-message" role="status">Первый администратор ещё не создан. На сервере выполните: <code>docker compose exec isk python -m backend.admin create-admin --username admin</code></div>}
     </form>
     <details className="login-help"><summary>Не получается войти?</summary><p>Если вы забыли пароль или у вас ещё нет учётной записи, обратитесь к администратору ИСК.</p></details>
    </div>
    <div className="login-card-bottom"><span className="login-bottom-line"/>Доступ к системе выдаёт администратор</div>
   </section>
  </div>
  <div className="login-page-footer"><span>ИСК</span><span>Интеллектуальная система контроля</span></div>
 </main>;
}
