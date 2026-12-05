import type {GoalActualRow,GoalDayStats} from './goal-actuals';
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
