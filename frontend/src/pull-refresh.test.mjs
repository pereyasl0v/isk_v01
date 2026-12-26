import test from 'node:test';
import assert from 'node:assert/strict';
import {bindPullRefresh, pullThreshold} from './pull-refresh.mjs';

function gesture(t) {
 const root=new EventTarget();
 root.closest=()=>null;
 globalThis.window={scrollY:0};
 t.after(()=>delete globalThis.window);
 const seen={calls:0,progress:0};
 const stop=bindPullRefresh(root,value=>seen.progress=value,()=>seen.calls++);
 const send=(type,y=0,x=0,count=1)=>{
  const e=new Event('touch'+type,{cancelable:true});
  e.touches=Array.from({length:type==='end'?0:count},()=>({clientX:x,clientY:y}));
  root.dispatchEvent(e);
  return e.defaultPrevented;
 };
 return {root,send,seen,stop};
}

test('refresh once on release, reset on cleanup',t=>{
 const {send,seen,stop}=gesture(t);
 send('start');
 assert.equal(send('move',pullThreshold),true);
 assert.deepEqual(seen,{calls:0,progress:1});
 send('end');send('end');
 assert.deepEqual(seen,{calls:1,progress:0});
 stop();send('start');send('move',100);send('end');
 assert.equal(seen.calls,1);
});

test('ignore scrolling, horizontal swipes, short pulls, cancellation, multi-touch and controls',t=>{
 const {root,send,seen}=gesture(t);
 window.scrollY=25;send('start');window.scrollY=0;send('move',100);send('end');
 send('start');assert.equal(send('move',15,90),false);send('move',120);send('end');
 send('start');send('move',30);send('end');
 send('start');send('move',100);send('move',40);send('end');
 send('start');send('move',100);send('cancel');send('end');
 send('start');send('move',110,0,2);send('end');
 root.closest=()=>root;send('start');send('move',110);send('end');
 assert.deepEqual(seen,{calls:0,progress:0});
});
