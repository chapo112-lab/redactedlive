(()=>{const P=HTMLMediaElement.prototype,op=P.play,opa=P.pause;window.__ev=[];
const st=()=>new Error().stack.split('\n').slice(2,6).map(s=>s.trim().replace(/https?:\/\/localhost:\d+\//,'')).join(' | ');
P.play=function(){if(this.tagName==='AUDIO'){if(String(this.src).startsWith('blob:'))window.__song=this;window.__ev.push(['play',+this.currentTime.toFixed(2),st()])}return op.call(this)};
P.pause=function(){if(this.tagName==='AUDIO')window.__ev.push(['pause',+this.currentTime.toFixed(2),st()]);return opa.call(this)};
const d=Object.getOwnPropertyDescriptor(P,'currentTime');Object.defineProperty(P,'currentTime',{get(){return d.get.call(this)},set(v){if(this.tagName==='AUDIO')window.__ev.push(['seek',+(+v).toFixed(2),st()]);d.set.call(this,v)}});
window.__rlProbe=()=>{const a=window.__song;return a?[+a.currentTime.toFixed(2),a.paused,+a.duration.toFixed(1)]:null};})();
