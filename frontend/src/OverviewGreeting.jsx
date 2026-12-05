import {useEffect, useRef} from 'react';
import {Heart, X} from 'lucide-react';
import './overviewGreeting.css';

const lastShownInSession = new Map();
const hour = 60 * 60 * 1000;

export default function OverviewGreeting({userId}) {
 const dialog = useRef(null);

 useEffect(() => {
  const key = 'isk:overview-greeting:' + userId;
  let lastShown = lastShownInSession.get(key) || 0;
  try {
   const stored = Number(localStorage.getItem(key));
   if (Number.isFinite(stored)) lastShown = Math.max(lastShown, stored);
  } catch {}
  const now = Date.now();
  if (lastShown > 0 && now - lastShown < hour) return;
  const element = dialog.current;
  element.showModal();
  lastShownInSession.set(key, now);
  try { localStorage.setItem(key, String(now)); } catch {}
  return () => {element.close();};
 }, [userId]);

 return <dialog ref={dialog} className="overview-greeting" aria-labelledby="overview-greeting-title"
  onClick={event => {
   if (event.target !== event.currentTarget) return;
   const box = event.currentTarget.getBoundingClientRect();
   if (event.clientX < box.left || event.clientX > box.right ||
       event.clientY < box.top || event.clientY > box.bottom) event.currentTarget.close();
  }}>
  <button type="button" className="overview-greeting-close" aria-label="Закрыть"
   onClick={() => dialog.current.close()}><X size={20}/></button>
  <Heart className="overview-greeting-heart" size={40} aria-hidden="true"/>
  <h2 id="overview-greeting-title">Настя самая лучшая!</h2>
  <button type="button" className="primary" autoFocus onClick={() => dialog.current.close()}>Хорошо</button>
 </dialog>;
}
