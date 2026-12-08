export type SurveyEntry = { date: string; score: number; comment: string };
export type SurveyPerson = { id: string; name: string; branch: string; average: number; entries: SurveyEntry[] };
export type SurveyStoreScore = { storeCode: string; score: number | null };
export type SurveyDetails = { people: SurveyPerson[]; error?: string; stores?: SurveyStoreScore[] };
export type SurveyScope = { personnelIds: string[] } | { storeCode: string } | { company: true };
export const surveyBranchKey = (value: string) => {
 const text=value.trim().toLocaleUpperCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
 const match=text.match(/^102\.500\.0*(\d+)$/) ?? text.match(/^0*(\d+)(?:\s*SUBE)?$/);
 return match?String(Number(match[1])):text;
};
function csvRows(text:string) {
 const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){row.push(cell);cell='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';}else cell+=c;}
 if(cell||row.length){row.push(cell);rows.push(row);}return rows;
}
function datePeriod(value:string) {
 const local=value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
 const iso=value.match(/^(\d{4})-(\d{2})-(\d{2})/);
 return local?`${local[3]}-${local[2].padStart(2,'0')}`:iso?`${iso[1]}-${iso[2]}`:null;
}
export function aggregateSurveyDetails(csv:string, period:string, scope:SurveyScope, names:Record<string,string>={}):SurveyDetails {
 const groups=new Map<string,SurveyPerson>();
 const ids='personnelIds' in scope?new Set(scope.personnelIds.map(id=>id.trim().toLowerCase()).filter(Boolean)):null;
 for(const row of csvRows(csv).slice(1)) {
  const id=(row[25]??'').trim().toLowerCase(),branch=(row[26]??'').trim(),date=(row[12]??'').trim();
  if(ids&&!ids.has(id))continue;
  if('storeCode' in scope&&(!scope.storeCode.trim()||surveyBranchKey(branch)!==surveyBranchKey(scope.storeCode)))continue;
  if(datePeriod(date)!==period)continue;
  const raw=(row[20]??'').trim().replace(',','.');if(!raw)continue;
  const score=Number(raw);if(!Number.isFinite(score)||score<1||score>5)continue;
  const name=id==='kasa'?'Kasa Sorumlusu':names[id]||(row[16]??'').trim()||'Personel adı bulunamadı';
  const key=`${surveyBranchKey(branch)}|${id||name}`;
  const person=groups.get(key)??{id,name,branch,average:0,entries:[]};
  person.entries.push({date,score,comment:(row[24]??'').trim()});groups.set(key,person);
 }
 const people=[...groups.values()].map(person=>({...person,average:person.entries.reduce((sum,e)=>sum+e.score,0)/person.entries.length}));
 people.sort((a,b)=>a.branch.localeCompare(b.branch,'tr')||a.name.localeCompare(b.name,'tr'));
 return {people};
}
export function surveyForStore(details:SurveyDetails|null|undefined,storeCode:string):SurveyDetails|null {
 return details?{...details,people:details.people.filter(person=>surveyBranchKey(person.branch)===surveyBranchKey(storeCode)),stores:details.stores?.filter(store=>surveyBranchKey(store.storeCode)===surveyBranchKey(storeCode))}:null;
}
export function withSurveyStoreScores(details:SurveyDetails|null, stores:SurveyStoreScore[], storeCode?:string):SurveyDetails|null {
 if(!details)return null;
 const unique=[...new Map(stores.map(store=>[surveyBranchKey(store.storeCode),store])).values()];
 for(const person of details.people)if(!unique.some(store=>surveyBranchKey(store.storeCode)===surveyBranchKey(person.branch)))unique.push({storeCode:person.branch,score:null});
 if(storeCode&&!unique.some(store=>surveyBranchKey(store.storeCode)===surveyBranchKey(storeCode)))unique.push({storeCode,score:null});
 return {...details,stores:storeCode?unique.filter(store=>surveyBranchKey(store.storeCode)===surveyBranchKey(storeCode)):unique};
}
export async function fetchSurveyDetails(period:string,currentPeriod:string,scope:SurveyScope,names:Record<string,string>):Promise<SurveyDetails|null> {
 if(period!==currentPeriod)return null;
 try {
  const response=await fetch('https://docs.google.com/spreadsheets/d/1Ppf_vGtlD6RInm0fxy3lDaV5Sy3LWggkH6Gw1wgciuA/gviz/tq?tqx=out:csv&gid=1022064089',{cache:'no-store',signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Error('Unavailable');
  const csv=await response.text();if(csv.trimStart().startsWith('<'))throw Error('Invalid CSV');
  return aggregateSurveyDetails(csv,period,scope,names);
 }catch{return {people:[],error:'Anket detayları şu anda alınamıyor. Lütfen yeniden deneyin.'};}
}
