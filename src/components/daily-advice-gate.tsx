"use client";
import {useEffect,useState} from 'react';
import styles from './daily-advice.module.css';
export function DailyAdviceGate({children}:{children:React.ReactNode}){
 const dayKey=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const [day,setDay]=useState(dayKey);
 useEffect(()=>{const refresh=()=>{if(document.visibilityState==='visible')setDay(dayKey());};window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);return()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};},[]);
 const [checking,setChecking]=useState(true),[advice,setAdvice]=useState<{title:string;body:string}|null>(null);
 useEffect(()=>{setChecking(true);setAdvice(null);let stopped=false;const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),18000);
  void(async()=>{try{
   const res=await fetch('/api/daily-advice',{method:'POST',cache:'no-store',signal:controller.signal});
   if(!res.ok)return;const data=await res.json();if(stopped||!data.advice)return;
   const claim=await fetch("/api/daily-advice",{method:"PATCH",signal:controller.signal});
   const claimed=await claim.json();
   if(!stopped&&claimed.claimed)setAdvice(data.advice);
  }catch{}finally{clearTimeout(timer);if(!stopped)setChecking(false);}})();
  return()=>{stopped=true;clearTimeout(timer);controller.abort();};
 },[day]);
 if(checking)return <main aria-busy="true"><p>Günlük önerin hazırlanıyor…</p></main>;
 if(advice)return <dialog aria-label="Günlük kişisel öneri" ref={node=>{if(node&&!node.open)node.showModal();}} className={styles.dialog} onCancel={()=>setAdvice(null)}><h2>{advice.title}</h2><p>{advice.body}</p><button autoFocus onClick={()=>setAdvice(null)}>Güne devam et</button></dialog>;
 return <>{children}</>;
}
