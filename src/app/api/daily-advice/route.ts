import {createHash} from 'node:crypto';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {fetchGoalActualRows,fetchGoalDayStats,fetchGoalStoreRows} from '@/lib/goal-actuals';
import {fetchSurveyDetails} from '@/lib/satisfaction-details';
import {buildDailyAdvice,buildLeadershipAdvice,turkeyClock,adviceGreeting} from '@/lib/daily-advice';
export const dynamic='force-dynamic';
const response=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
async function context(){
 const client=await createClient();const {data:{user}}=await client.auth.getUser();if(!user)return null;
 const {data:profile}=await client.from('profiles').select('approval,full_name,role,store:stores(name)').eq('id',user.id).single();
 if(profile?.approval!=='approved')return null;
 const clock=turkeyClock();const hash=createHash('sha256').update(`daily-advice:${user.id}:${clock.day}`).digest('hex');
 const id=`${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-a${hash.slice(17,20)}-${hash.slice(20,32)}`;
 return {user,profile,clock,id,admin:createAdminClient()};
}
export async function POST(){
 try{const ctx=await context();if(!ctx)return response({advice:null});
  const {admin,user,profile,clock,id}=ctx;
  const existing=await admin.from('notifications').select('id,title,body,read_at').eq('id',id).eq('profile_id',user.id).maybeSingle();
  if(existing.error)throw existing.error;
  const title=`${adviceGreeting(clock.hour)}, ${String(profile.full_name||'').trim().split(/\s+/)[0]||'bugün yeni bir fırsat'}!`;
  if(existing.data)return response({advice:existing.data.read_at?null:{...existing.data,title},day:clock.day});
  const leadership=profile.role==='manager'||profile.role==='management'||profile.role==='admin';
  let advice:{area:string|null;body:string};
  if(leadership){
   const [rows,stats]=await Promise.all([fetchGoalStoreRows(),fetchGoalDayStats()]);
   const relation=profile.store as {name:string}|{name:string}[]|null;
   const store=Array.isArray(relation)?relation[0]?.name??'':relation?.name??'';
   advice=buildLeadershipAdvice(rows,profile.role as 'manager'|'management'|'admin',store,stats,clock.day);
  }else{
   const [rows,stats,surveys]=await Promise.all([fetchGoalActualRows(),fetchGoalDayStats(),fetchSurveyDetails(clock.day.slice(0,7),clock.day.slice(0,7),{personnelIds:[user.id]}, {})]);
   const scores=surveys?.people.flatMap(p=>p.entries)??[];
   advice=buildDailyAdvice(rows,user.id,stats,clock.day,scores.length>=3?scores.reduce((sum,e)=>sum+e.score,0)/scores.length:null);
  }
  const inserted=await admin.from('notifications').insert({id,profile_id:user.id,title,body:advice.body,level:'info',link_path:`/hedef-gerceklesen?view=${leadership?(profile.role==='manager'?'store':'company'):'employee'}`}).select('id,title,body,read_at').single();
  if(inserted.error){if(inserted.error.code!=='23505')throw inserted.error;const retry=await admin.from('notifications').select('id,title,body,read_at').eq('id',id).eq('profile_id',user.id).single();if(retry.error)throw retry.error;return response({advice:retry.data.read_at?null:{...retry.data,title},day:clock.day});}
  return response({advice:inserted.data,day:clock.day});
 }catch{return response({advice:null},503);}
}
export async function PATCH(){
 try{const ctx=await context();if(!ctx)return response({claimed:false},401);
 const result=await ctx.admin.from('notifications').update({read_at:new Date().toISOString()}).eq('id',ctx.id).eq('profile_id',ctx.user.id).is('read_at',null).select('id');
 if(result.error)throw result.error;return response({claimed:Boolean(result.data?.length)});
 }catch{return response({claimed:false},503);}
}
