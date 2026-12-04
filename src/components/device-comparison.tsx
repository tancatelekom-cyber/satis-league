"use client";
import { useEffect, useRef, useState } from "react";
import type { ComparisonProduct, DeviceComparisonResult } from "@/lib/device-comparison";
import styles from "./device-comparison.module.css";
const money=(value:number|null)=>value!==null&&value>0?value.toLocaleString("tr-TR",{style:"currency",currency:"TRY",maximumFractionDigits:0}):"Fiyat bulunamadı";
const keyOf=(value:string)=>value.toLocaleLowerCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i").replace(/\s+/g," ").trim();
export function DeviceComparison({products}:{products:ComparisonProduct[]}) {
 const [keys,setKeys]=useState<[string,string]>(["",""]),[queries,setQueries]=useState<[string,string]>(["",""]),[result,setResult]=useState<DeviceComparisonResult|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [category,setCategory]=useState(""),[brands,setBrands]=useState<[string,string]>(["",""]);
 const categoryOptions=[...new Set(products.map(p=>p.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"tr"));
 const controller=useRef<AbortController|null>(null);
 useEffect(()=>()=>controller.current?.abort(),[]);
 function change(index:number,value:string){controller.current?.abort();setBusy(false);setResult(null);setError("");setKeys(old=>index===0?[value,old[1]]:[old[0],value]);}
 async function compare(){
  if(!keys[0]||!keys[1]||keys[0]===keys[1])return;
  controller.current?.abort();const current=new AbortController();controller.current=current;setBusy(true);setError("");setResult(null);
  try{const response=await fetch("/api/device-comparison",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({keys}),signal:current.signal});const data=await response.json();if(!response.ok)throw Error(data.error||"Karşılaştırma alınamadı.");if(!current.signal.aborted)setResult(data);}
  catch(cause){if(!current.signal.aborted)setError(cause instanceof Error?cause.message:"Karşılaştırma alınamadı.");}
  finally{if(controller.current===current)setBusy(false);}
 }
 const selected=keys.map(key=>products.find(p=>p.key===key));
 const names=new Map<string,string>();result?.specs.forEach(spec=>spec.features.forEach(feature=>{if(!names.has(keyOf(feature.name)))names.set(keyOf(feature.name),feature.name);}));
 const getFeature=(index:number,key:string)=>result?.specs[index].features.find(feature=>keyOf(feature.name)===key)?.value??"Belirtilmemiş";
 const difference=result&&result.products[0].pk!==null&&result.products[1].pk!==null?result.products[0].pk!-result.products[1].pk!:null;
 return <section className={styles.panel}>
  <div className={styles.selector} style={{marginBottom:20}}><label htmlFor="compare-category">Kategori</label><select id="compare-category" value={category} onChange={e=>{controller.current?.abort();setBusy(false);setResult(null);setError("");setCategory(e.target.value);setBrands(["",""]);setKeys(["",""]);setQueries(["",""]);}}><option value="">Tüm kategoriler</option>{categoryOptions.map(value=><option key={value} value={value}>{value}</option>)}</select></div>
  <div className={styles.selectors}>{([0,1] as const).map(index=>{
   const categoryProducts=products.filter(p=>!category||p.category===category);
   const brandOptions=[...new Set(categoryProducts.map(p=>p.brand).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"tr"));
   const found=categoryProducts.filter(p=>(!brands[index]||p.brand===brands[index])&&keyOf(`${p.name} ${p.brand} ${p.category}`).includes(keyOf(queries[index])));
   const options=selected[index]&&!found.some(p=>p.key===keys[index])?[selected[index]!,...found]:found;
   return <div className={styles.selector} key={index}><label htmlFor={`compare-search-${index}`}>{index+1}. Ürün</label><label htmlFor={`compare-brand-${index}`}>Marka</label><select id={`compare-brand-${index}`} value={brands[index]} onChange={e=>{const value=e.target.value;setBrands(old=>index===0?[value,old[1]]:[old[0],value]);change(index,"");}}><option value="">Tüm markalar</option>{brandOptions.map(brand=><option key={brand} value={brand}>{brand}</option>)}</select><input id={`compare-search-${index}`} type="search" placeholder="Marka veya model ara" value={queries[index]} onChange={e=>setQueries(old=>index===0?[e.target.value,old[1]]:[old[0],e.target.value])}/><select aria-label={`${index+1}. karşılaştırılacak ürün`} value={keys[index]} onChange={e=>change(index,e.target.value)}><option value="">Ürün seçin</option>{options.map(p=><option key={p.key} value={p.key} disabled={keys[1-index]===p.key}>{p.name} · {p.brand}</option>)}</select>{selected[index]?<span>{selected[index]!.category} · PK: {money(selected[index]!.pk)}</span>:null}</div>;
  })}</div>
  <button className={styles.button} disabled={busy||!keys[0]||!keys[1]||keys[0]===keys[1]} onClick={compare}>{busy?"Fiyat ve özellikler alınıyor…":result?"Yenile / Karşılaştır":"Karşılaştır"}</button>
  {error?<p className={styles.error} role="alert">{error}</p>:null}
  <div aria-live="polite">{busy?<p>Seçilen modellerin özellikleri aynı kaynaktan doğrulanıyor.</p>:null}</div>
  {result?<>
    <p className={styles.difference}>{difference===null?"Fiyat farkı için iki ürünün de PK fiyatı bulunmalı.":difference===0?"İki ürünün PK fiyatı aynı.":`${difference<0?result.products[0].name:result.products[1].name}, ${money(Math.abs(difference))} daha uygun.`}</p>
    <p className={styles.meta}>Son kontrol: {new Date(result.checkedAt).toLocaleString("tr-TR",{timeZone:"Europe/Istanbul"})}</p>
    <div className={styles.tableWrap}><table className={styles.table}>
      <thead><tr><th>Karşılaştırma</th>{result.products.map(p=><th key={p.key}>{p.name}</th>)}</tr></thead>
      <tbody>
        <tr><th>PK fiyatı</th>{result.products.map(p=><td className={styles.price} key={p.key}>{money(p.pk)}</td>)}</tr>
        <tr><th>Marka</th>{result.products.map(p=><td key={p.key}>{p.brand}</td>)}</tr>
        <tr><th>Kategori</th>{result.products.map(p=><td key={p.key}>{p.category}</td>)}</tr>
        <tr><th>Taksit seçenekleri</th>{result.products.map(p=><td key={p.key}>{p.installments.length?<ul className={styles.plans}>{p.installments.map((plan,i)=><li key={i}>{plan.months} ay × {money(plan.monthly)}<br/><small>Toplam {money(plan.total)}</small></li>)}</ul>:"Taksit bilgisi bulunamadı"}</td>)}</tr>
        <tr><th>Teknik özellikler</th>{result.specs.map((spec,i)=><td key={i}>{spec.status==="ok"?<a href={spec.sourceUrl!} target="_blank" rel="noopener noreferrer">{spec.source ?? "Turkcell"} ürününü incele ↗</a>:spec.message}</td>)}</tr>
        {[...names].map(([key,label])=><tr key={key} className={getFeature(0,key)!==getFeature(1,key)?styles.different:undefined}><th>{label}</th><td>{getFeature(0,key)}</td><td>{getFeature(1,key)}</td></tr>)}
      </tbody>
    </table></div>
    <p className={styles.meta}>Fiyatlar kendi PK listenizden, teknik özellikler iki ürün için de aynı kaynaktan (Turkcell veya Akakçe) alınır. Açık sarı satırlar farklı özellikleri gösterir.</p>
  </>:null}
 </section>;
}
