const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),ts=require('typescript'),path=require('path');
const exportsLib={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/season-table-save.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsLib,require,Date});
function fixture(mode='employee',fail=false){
 const calls=[],writes=[],deletes=[];
 const rows={seasons:{mode,scoring:'points'},season_products:[{id:'p',name:'Ürün',base_points:3}],season_store_multipliers:[{store_id:'s',multiplier:2}],profiles:Array.from({length:201},(_,i)=>({id:'t'+i,store_id:'s'})),season_sales_entries:[{id:'keep',product_id:'p',target_profile_id:'t0',target_store_id:'s',created_at:'2026-12-01'},{id:'duplicate',product_id:'p',target_profile_id:'t0',target_store_id:'s',created_at:'2026-12-01'},{id:'zero',product_id:'p',target_profile_id:'zero',target_store_id:'zero',created_at:'2026-12-01'}]};
 const client={from(table){let op='read';const q={select(){return this},eq(){return this},gte(){return this},lt(){return this},order(){return this},range(){return this},single(){return this},in(k,ids){if(op==='delete')deletes.push(...ids);return this},upsert(data){op='write';writes.push(...data);return this},delete(){op='delete';return this},then(resolve,reject){calls.push([table,op]);return Promise.resolve({data:rows[table],error:fail&&op==='write'?{message:'write failed'}:null}).then(resolve,reject)}};return q}};
 return {client,calls,writes,deletes};
}
test('201 employee quantities use two bulk writes with identical scores and preserved ids',async()=>{
 const f=fixture(),form=new FormData();for(let i=0;i<201;i++)form.set(`qty__t${i}__p`,'4');form.set('qty__zero__p','0');
 await exportsLib.saveSeasonTableBatch(f.client,form,'season','2026-12-01','2026-12-01','2027-01-01');
 assert.equal(f.writes.length,201);assert.equal(f.calls.filter(c=>c[1]==='write').length,2);assert.ok(f.calls.length<12);
 assert.equal(f.writes[0].id,'keep');assert.equal(f.writes[0].created_at,'2026-12-01');assert.equal(f.writes[0].raw_score,12);assert.equal(f.writes[0].score,24);assert.deepEqual(f.deletes,['duplicate','zero']);
});
test('store scoring uses store multiplier and a write error prevents deletions',async()=>{
 const f=fixture('store'),form=new FormData();form.set('qty__s__p','5');
 await exportsLib.saveSeasonTableBatch(f.client,form,'season','2026-12-01','2026-12-01','2027-01-01');assert.equal(f.writes[0].score,30);assert.equal(f.writes[0].target_store_id,'s');assert.equal(f.writes[0].target_profile_id,null);
 const broken=fixture('store',true);await assert.rejects(exportsLib.saveSeasonTableBatch(broken.client,form,'season','2026-12-01','2026-12-01','2027-01-01'),/write failed/);assert.equal(broken.deletes.length,0);
});
