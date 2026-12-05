import {useEffect, useId, useRef, useState} from 'react';
import {NavLink, useLocation, useNavigate} from 'react-router-dom';
import {ChevronDown, CircleCheck} from 'lucide-react';

const routes = [
 ['/', '/wb/overview'],
 ['/digitization', '/wb/finance'],
 ['/stocks', '/wb/stocks'],
 ['/replenishment', '/wb/forecast'],
];
const title = account => (account.marketplace === 'wb' ? 'WB' : 'Ozon') +
 ' · Кабинет ' + (account.sid || account.client_id);

function MarketplaceIcon({account}) {
 const marketplace = account.marketplace === 'wb' ? 'wb' : 'ozon';
 return <span className={'marketplace-symbol marketplace-symbol-'+marketplace} aria-hidden="true">
  <span className="marketplace-symbol-text">{marketplace==='wb'?'wb':'oz'}</span>
 </span>;
}

export default function AccountSwitcher({accounts, current, selectAccount}) {
 const [open, setOpen] = useState(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const root = useRef(null);
 const trigger = useRef(null);
 const id = useId();
 const location = useLocation();
 const navigate = useNavigate();
 const connected = accounts.filter(account => account.connected);

 useEffect(() => {
  if (!open) return;
  const outside = event => {
   if (!root.current?.contains(event.target)) setOpen(false);
  };
  const escape = event => {
   if (event.key === 'Escape') {
    setOpen(false);
    trigger.current?.focus();
   }
  };
  document.addEventListener('pointerdown', outside);
  document.addEventListener('keydown', escape);
  return () => {
   document.removeEventListener('pointerdown', outside);
   document.removeEventListener('keydown', escape);
  };
 }, [open]);
 useEffect(() => {setOpen(false);}, [location.pathname]);

 async function choose(account) {
  if (busy) return;
  if (account.id === current?.id) {setOpen(false); return;}
  setBusy(true);
  setError('');
  try {
   // Update the route together with the refreshed account to avoid route-guard redirects.
   await selectAccount(account, () => {
    const pair = routes.find(pair => pair.includes(location.pathname));
    const crossMarketplace = account.marketplace !== current?.marketplace;
    if (crossMarketplace && pair) navigate(pair[account.marketplace === 'wb' ? 1 : 0], {replace:true});
    else if (crossMarketplace && ['/products','/in-transit','/logs','/wb/slot-alerts'].includes(location.pathname))
     navigate(account.marketplace === 'wb' ? '/wb/overview' : '/', {replace:true});
   });
   setOpen(false);
   trigger.current?.focus();
  } catch (e) {setError(e.message);}
  finally {setBusy(false);}
 }

 return <div className="account-switcher" ref={root}>
  <button type="button" className="account" ref={trigger} title={current ? title(current) : undefined} aria-expanded={open} aria-controls={id}
   onClick={() => {setOpen(value => !value); setError('');}}>
   {current&&<MarketplaceIcon account={current}/>}
   <span className="account-switcher-current">{current ? title(current) : 'Выбрать магазин'}</span>
   <ChevronDown size={15} aria-hidden="true"/>
  </button>
  {open&&<div id={id} className="account-switcher-popover" aria-label="Переключение магазина">
   <strong className="account-switcher-caption">Мои магазины</strong>
   <div className="account-switcher-list" aria-busy={busy}>
    {connected.map(account => <button type="button" key={account.id} disabled={busy}
     className={'account-switcher-option'+(account.id===current?.id?' selected':'')}
     title={title(account)} aria-pressed={account.id===current?.id} onClick={() => choose(account)}>
     <MarketplaceIcon account={account}/>
     <span className="account-switcher-name">{title(account)}</span>
     {account.id===current?.id&&<CircleCheck size={17} aria-label="Выбранный магазин"/>}
    </button>)}
   </div>
   {!connected.length&&<p>Добавьте кабинет, чтобы выбрать магазин.</p>}
   {busy&&<p role="status">Переключаем магазин…</p>}
   {error&&<p role="alert">{error}</p>}
   <NavLink to="/connection" className="account-switcher-manage">Управление кабинетами</NavLink>
  </div>}
 </div>;
}
