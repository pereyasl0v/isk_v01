// Distances are CSS pixels. Decide direction before taking over a scroll.
export const pullThreshold = 78;

export function bindPullRefresh(root, progress, refresh) {
  let start = null;
  let distance = 0;
  const reset = () => {
    start = null;
    if (distance) progress(0);
    distance = 0;
  };
  function begin(event) {
    reset();
    if (event.touches.length !== 1 || window.scrollY > 0 || event.defaultPrevented) return;
    if (event.target.closest('input,textarea,select,button,a,[contenteditable],dialog,[role="dialog"],[role="slider"],canvas')) return;
    for (let node = event.target; node && node !== root; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return;
    }
    start = event.touches[0];
  }
  function move(event) {
    if (!start) return;
    if (event.touches.length !== 1 || window.scrollY > 0 || event.defaultPrevented) return reset();
    const point = event.touches[0];
    const dy = point.clientY - start.clientY;
    const dx = Math.abs(point.clientX - start.clientX);
    if (!distance && Math.max(Math.abs(dy), dx) < 6) return;
    if (dy <= dx || dy <= 0) return reset();
    if (event.cancelable) event.preventDefault();
    distance = dy;
    progress(Math.min(1, dy / pullThreshold));
  }
  function finish(event) {
    const trigger = distance >= pullThreshold && !event.touches.length && window.scrollY <= 0;
    reset();
    if (trigger) refresh();
  }
  root.addEventListener('touchstart', begin, {passive:true});
  root.addEventListener('touchmove', move, {passive:false});
  root.addEventListener('touchend', finish);
  root.addEventListener('touchcancel', reset);
  return () => {
    root.removeEventListener('touchstart', begin);
    root.removeEventListener('touchmove', move);
    root.removeEventListener('touchend', finish);
    root.removeEventListener('touchcancel', reset);
    reset();
  };
}
