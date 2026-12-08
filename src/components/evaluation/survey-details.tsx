"use client";
import {useState} from 'react';
import {createPortal} from 'react-dom';
import {surveyBranchKey, type SurveyDetails, type SurveyPerson} from '@/lib/satisfaction-details';
import styles from './survey-details.module.css';
const number=(value:number)=>value.toLocaleString('tr-TR',{minimumFractionDigits:2,maximumFractionDigits:2});
export function SurveyDetailsButton({details,label,average}:{details:SurveyDetails|null|undefined;label:string;average?:number}) {
 const [open,setOpen]=useState(false);
 if(!details)return <>{label}</>;
 return <><button type="button" className={`${styles.trigger} ${average === undefined ? "" : average < 4.5 ? styles.below : styles.good}`} aria-label={`Memnuniyet anket detayları: ${label}`} onClick={e=>{e.preventDefault();e.stopPropagation();setOpen(true);}}>{label} <span aria-hidden="true">▸</span></button>{open?createPortal(<dialog aria-label="Memnuniyet anketleri" ref={node=>{if(node&&!node.open)node.showModal();}} className={styles.dialog} onCancel={()=>setOpen(false)} onClick={e=>e.stopPropagation()}><div className={styles.head}><h2>Memnuniyet anketleri</h2><button type="button" autoFocus onClick={()=>setOpen(false)}>Kapat</button></div>{details.error?<p role="alert">{details.error}</p>:null}
{details.stores ? details.stores.map(store => <section key={store.storeCode} className={styles.store}>
 <div className={styles.storeHeading}><h3>{store.storeCode}</h3><strong>Şube anket skoru: {store.score === null ? 'Veri bulunamadı' : `${number(store.score)} / 5`}</strong></div>
 <SurveyPeople people={details.people.filter(person=>surveyBranchKey(person.branch)===surveyBranchKey(store.storeCode))}/>
</section>) : !details.error ? <SurveyPeople people={details.people}/> : null}
</dialog>,document.body):null}</>;
}
function SurveyPeople({people}:{people:SurveyPerson[]}) {
 return people.length ? <>{people.map((person,index)=><details className={styles.person} key={`${person.branch}-${person.id}-${index}`}><summary><strong>{person.name}</strong><span>{person.branch} · {person.entries.length} anket · Ortalama: <b className={person.average < 4.5 ? styles.below : styles.good}>{number(person.average)}</b></span></summary><div className={styles.scroll}><table><thead><tr><th>Anket tarihi</th><th>Not</th><th>Açıklama</th></tr></thead><tbody>{person.entries.map((entry,i)=><tr key={i}><td>{entry.date}</td><td>{number(entry.score)}</td><td>{entry.comment||'Açıklama yok'}</td></tr>)}</tbody></table></div></details>)}</> : <p>Bu ay için anket detayı bulunamadı.</p>;
}
export function EmployeeSurveySummary({details}:{details:SurveyDetails|null}) {
 if(!details)return null;
 const entries=details.people.flatMap(person=>person.entries);
 const average=entries.length&&!details.error?entries.reduce((sum,e)=>sum+e.score,0)/entries.length:undefined;
 const label=entries.length?`${number(entries.reduce((sum,e)=>sum+e.score,0)/entries.length)} / 5 (${entries.length} anket)`:'Anket bulunamadı';
 return <section className={styles.panel}><h3>Memnuniyet anket ortalaması</h3><SurveyDetailsButton details={details} average={average} label={details.error?'Detaylar alınamadı':label}/></section>;
}
