import type {GoalActualRow,GoalDayStats,GoalStoreRow} from './goal-actuals';
import {getGoalAchievementActual} from './goal-actuals';
import {surveyBranchKey} from './satisfaction-details';
export function turkeyClock(date=new Date()) {
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(date);
 const get=(key:string)=>parts.find(p=>p.type===key)!.value;
 return {day:`${get('year')}-${get('month')}-${get('day')}`,hour:Number(get('hour'))};
}
export function adviceGreeting(hour:number){return hour>=5&&hour<12?'Günaydın':hour>=12&&hour<17?'Tünaydın':hour>=17&&hour<22?'İyi akşamlar':'İyi geceler';}
const normalize=(s:string)=>s.toLocaleUpperCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/İ/g,'I');
const tips:[RegExp,string][]=[
 [/AKSESUAR/,'Bugün cihaz alan müşteriye kullanımına uygun bir aksesuar öner. “Telefonunu korumak için kılıf ve ekran koruyucuyu birlikte değerlendirelim mi?” diye sorabilirsin.'],
 [/REKONTRAT/,'Uygun müşterilerin taahhüt bitiş tarihini kontrol et. “Mevcut paketiniz kullanımınıza yetiyor mu? Birlikte kontrol edelim mi?” diyerek başlayabilirsin.'],
 [/SOL|SUPERONLINE/,'Müşterine ev internetinden memnun olup olmadığını sor. “Evde internet en çok hangi odada yavaşlıyor?” sorusuyla ihtiyacını anlayabilirsin.'],
 [/ODAK|TECNO|XIAOMI/,'Odak cihazı ihtiyacı uygun müşteriye kısa bir deneyimle tanıt. Kamera veya ekran gibi önemsediği bir özelliği birlikte deneyin.'],
 [/TERMINAL|SMARTPHONE|TABLET/,'Müşteriye ihtiyacına uygun iki cihaz sun. “Telefonunda en çok neyi geliştirmek istersin: kamera, şarj süresi veya hız?” sorusuyla başlayabilirsin.'],
 [/AKTIVASYON/,'Müşterinin konuşma ve internet kullanımını öğren. “Paketiniz ay sonuna kadar yetiyor mu?” diye sorup ihtiyacına uygun seçeneği açıkça anlat.'],
 [/URETIM/,'Görüşmeye müşterinin öncelikli ihtiyacını sorarak başla. Uygun çözümü ve ücretini net özetleyip “Bu seçenek ihtiyacınızı karşılıyor mu?” diye teyit et.'],
 ];
export function buildDailyAdvice(rows:GoalActualRow[],id:string,stats:GoalDayStats,day:string,surveyAverage:number|null=null) {
 const own=rows.filter(r=>r.personnelId.trim().toLowerCase()===id.toLowerCase()&&r.periodMonth===day.slice(0,7));
 const groups=new Map<string,GoalActualRow[]>();
 for(const row of own){const list=groups.get(row.mainCategory)??[];list.push(row);groups.set(row.mainCategory,list);}
 const candidates:{title:string;ratio:number;tip:string}[]=[];
 for(const [title,items] of groups){
  const key=normalize(title),tip=tips.find(([pattern])=>pattern.test(key))?.[1];
  if(!tip||items.some(r=>r.targetUpdating)||stats.workedDays<=0||stats.totalDays<=0)continue;
  const main=items.filter(r=>!r.subCategory);const source=main.length?main:items;
  if(source.some(r=>r.target===null||!Number.isFinite(r.actual)))continue;
  const target=source.reduce((sum,r)=>sum+(r.target??0),0),actual=source.reduce((sum,r)=>sum+r.actual,0);
  if(target<=0||actual<0)continue;
  candidates.push({title,ratio:actual/target*stats.totalDays/stats.workedDays,tip});
 }
 if(surveyAverage!==null&&surveyAverage<4.5)candidates.push({title:'Memnuniyet',ratio:surveyAverage/4.5,tip:'Her işlemin sonunda yapılan işlemi ve ücretini kısaca özetle. “Aklınızda kalan veya tekrar açıklamamı istediğiniz bir konu var mı?” diye sor.'});
 candidates.sort((a,b)=>a.ratio-b.ratio||a.title.localeCompare(b.title,'tr'));
 const weak=candidates.find(c=>c.ratio<1);
 if(weak)return {area:weak.title,body:`Bugünkü odağın: ${weak.title}.\n\n${weak.tip}`};
 return {area:null,body:candidates.length?'Hedef tempon iyi gidiyor. Bugün de her müşterinin ihtiyacını dinle, uygun çözümü ve ücretini net anlat, görüşmeyi müşterinin sorularını yanıtlayarak tamamla.':'Bugün her müşterinin öncelikli ihtiyacını sorarak başla. Uygun çözümü ve ücretini net anlat, işlem sonunda “Aklınızda kalan bir konu var mı?” diye teyit et.'};
}

function leadershipAction(title:string) {
 const key=normalize(title);
 if(/WEB.*KONTOR/.test(key))return 'Web Kontör işlemlerinde güncel satış fiyatı ve maliyeti kontrol et. Düşük marjla sonuçlanan işlemleri belirleyip fiyat uygulamasını ekiple netleştir. Gün ortasında işlem adedi ve toplam kârlılığı kontrol et.';
 if(/AKSESUAR/.test(key))return 'Ekipte her cihaz görüşmesinde ihtiyaca uygun aksesuar teklifini standartlaştır. İlk üç görüşmede teklifi birlikte gözlemle; gün ortasında teklif ve satış sonuçlarını kontrol et.';
 if(/SOL|SUPERONLINE/.test(key))return 'Ekibe ev interneti ihtiyacını sorma ve uygun müşteride altyapı sorgulama görevi ver. Gün ortasında sorgu ve satış sonuçlarını birlikte inceleyip sonuçlanmayan görüşmeleri takip et.';
 if(/REKONTRAT/.test(key))return 'Taahhüdü sona yaklaşan uygun müşterilerin kontrolünü ekip arasında paylaştır. Gün ortasında kontrol edilen, teklif verilen ve işlemi tamamlanan müşteri adetlerini karşılaştır.';
 if(/ODAK|TECNO|XIAOMI/.test(key))return 'Ekiple odak cihazın iki temel faydasını kısa bir ürün denemesinde çalış. Uygun müşterilere cihazı denetmelerini iste; gün ortasında tanıtım ve satış adetlerini kontrol et.';
 if(/TERMINAL|SMARTPHONE|TABLET/.test(key))return 'İlk üç uygun müşteri görüşmesini ekiple birlikte değerlendir. İhtiyaç analizi, iki uygun cihaz sunumu ve teklif sonrası takibin yapıldığını kontrol et; gün ortasında sorgu ve satış adetlerini gözden geçir.';
 if(/AKTIVASYON/.test(key))return 'Ekibin müşteri kullanımını ve paket ihtiyacını görüşmenin başında belirlemesini sağla. Gün ortasında uygun teklif ve tamamlanan aktivasyon adetlerini kontrol et.';
 return 'Bu kalemin günlük ihtiyacını ekip içinde net görevlerle paylaştır. Gün ortasında gerçekleşeni kontrol et, tamamlanmayan görevlerde engeli belirleyip sorumlusuyla çöz.';
}
export function buildLeadershipAdvice(rows:GoalStoreRow[],role:'manager'|'management'|'admin',store:string,stats:GoalDayStats,day:string) {
 const company=role!=='manager';
 const current=rows.filter(r=>r.periodMonth===day.slice(0,7)&&!r.separateInfo&&r.includeProjection&&!r.targetIsPercent&&!r.actualIsPercent&&(company||Boolean(store.trim())&&surveyBranchKey(r.storeCode)===surveyBranchKey(store)));
 const groups=new Map<string,GoalStoreRow[]>();
 for(const row of current){const key=JSON.stringify([row.storeCode,row.mainCategory]);groups.set(key,[...(groups.get(key)??[]),row]);}
 const metrics:{store:string;title:string;target:number;actual:number;rawActual:number;projected:number}[]=[];
 if(stats.workedDays>0&&stats.totalDays>0)for(const items of groups.values()){
  const main=items.filter(r=>!r.subCategory);const source=main.length?main:items;
  if(source.some(r=>r.target===null||!Number.isFinite(r.actual)))continue;
  const target=source.reduce((sum,r)=>sum+(r.target??0),0);
  if(target<=0)continue;
  const scope=company?'company':'store';
  const actual=source.reduce((sum,r)=>sum+getGoalAchievementActual(r,scope,r.actual),0);
  const projected=source.reduce((sum,r)=>sum+getGoalAchievementActual(r,scope,r.actual*stats.totalDays/stats.workedDays),0);
  if(actual<0)continue;
  metrics.push({store:items[0].storeCode,title:items[0].mainCategory,target,actual,rawActual:source.reduce((sum,r)=>sum+getGoalAchievementActual(r,"store",r.actual),0),projected});
 }
 const categories=new Map<string,typeof metrics>();for(const metric of metrics)categories.set(metric.title,[...(categories.get(metric.title)??[]),metric]);
 const totals=[...categories].map(([title,items])=>({title,items,target:items.reduce((s,r)=>s+r.target,0),actual:items.reduce((s,r)=>s+r.actual,0),projected:items.reduce((s,r)=>s+r.projected,0)})).sort((a,b)=>a.projected/a.target-b.projected/b.target||a.title.localeCompare(b.title,'tr'));
 const weak=totals.find(r=>r.projected<r.target);
 if(!weak)return {area:null,body:totals.length?`${company?'Firma':'Şube'} hedef temposu şu anda hedefin altında değil. Bugün gün ortasında gerçekleşenleri kontrol et; hız kaybeden kalemi belirleyip sorumlusuyla gün sonu aksiyonunu netleştir.`:`${company?'Firma':'Şube'} için güncel ve hesaplanabilir hedef verisi bulunamadı. Bugünkü ilk işin: ${company?'şube müdürleriyle':'ekibinle'} eksik veya güncellenen hedef kayıtlarını kontrol edip tamamlanmasını sağlamak. Veri gelmeden satış açığı tahmini yapma.`};
 const priority=[...weak.items].sort((a,b)=>a.projected/a.target-b.projected/b.target||a.store.localeCompare(b.store,'tr'))[0];
 const number=(n:number)=>n.toLocaleString('tr-TR',{maximumFractionDigits:2});
 const money=/CIRO|KARLILIK/.test(normalize(weak.title)),unit=money?' TL':/PUAN/.test(normalize(weak.title))?' puan':' adet';
 const need=stats.remainingDays>0?Math.ceil(Math.max(0,priority.target-priority.rawActual)/stats.remainingDays):null;
 const evidence=`${company?'Firma':'Şube'} hedefi: ${number(weak.target)}${unit}. Gerçekleşen: ${number(weak.actual)}${unit}. Ay sonu hedef karşılama öngörüsü: %${number(weak.projected/weak.target*100)}.`;
 const daily=need===null?'Kalan gün bilgisi olmadığı için günlük ihtiyaç hesaplanamadı.':`${priority.store} için kalan günlerde günlük ihtiyaç: ${number(need)}${unit}.`;
 const action=leadershipAction(weak.title);
 return {area:weak.title,body:`Bugünkü odağın: ${weak.title}.\n\n${evidence}\n${company?`Öncelikli şube: ${priority.store}.\n`:''}${daily}\n\n${company?`${priority.store} müdürüyle bugün şu planı netleştir: `:''}${action}${company?' Gün sonu gerçekleşenini müdürden al ve günlük ihtiyaçla karşılaştır.':''}`};
}
