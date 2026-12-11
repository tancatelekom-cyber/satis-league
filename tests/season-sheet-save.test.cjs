const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),path=require('node:path');
function setup(rows){
 const source=fs.readFileSync(path.join(__dirname,'../src/app/admin/actions.ts'),'utf8');
 const action=source.slice(source.indexOf('async function importSeasonSalesFromSheet('),source.indexOf('export async function updateStoreAction')).replace('async function importSeasonSalesFromSheet(', 'export async function importSeasonSalesFromSheet(');
 let saved;
 const tables={seasons:{id:'season',mode:'employee'},season_products:[{id:'product'}],profiles:[{id:'person',store_id:'store'}],season_sales_entries:[{target_profile_id:'old-person',target_store_id:null}]};
 const client={from(table){const query={select(){return this},eq(){return this},gte(){return this},lt(){return this},in(){return this},single(){return Promise.resolve({data:tables[table]})},then(resolve,reject){return Promise.resolve({data:tables[table]}).then(resolve,reject)}};return query}};
 const exports={};
 vm.runInNewContext(ts.transpileModule(action,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,FormData,Error,requireAdminAccess:async()=>{},getRedirectTo:()=>'/admin/sezon-satislari',createAdminClient:()=>client,normalizeMonthInput:s=>s+'-01',getMonthRange:()=>({start:'2026-12-01',endExclusive:'2027-01-01',monthKey:'2026-12'}),fetchSeasonSalesSheetRows:async()=>rows,redirectWithMessage:message=>{throw Error(message)},persistSeasonTable:async(data,message)=>{saved={data,message}}});
 return {run:()=>{const form=new FormData();form.set('seasonId','season');form.set('entryMonth','2026-12');return exports.importSeasonSalesFromSheet(form)},saved:()=>saved};
}
test('sheet import invokes the same table save with selected month and consolidated quantities',async()=>{
 const row={seasonId:'season',month:'2026-12',profileId:'person',productId:'product',value:3};
 const context=setup([row,{...row,value:4},{...row,month:'2026-11',value:99},{...row,seasonId:'other',value:99}]);
 await context.run();const {data,message}=context.saved();
 assert.equal(data.get('seasonId'),'season');assert.equal(data.get('entryMonth'),'2026-12');
 assert.equal(data.get('qty__person__product'),'7');assert.equal(data.get('qty__old-person__product'),'0');assert.match(message,/kaydedildi/);
});
test('unmatched sheet data never invokes save or removes existing records',async()=>{
 const context=setup([{seasonId:'season',month:'2026-12',profileId:'unknown',productId:'product',value:3}]);
 await assert.rejects(context.run(),/eşleşmedi/);assert.equal(context.saved(),undefined);
});
test('bulk update selects active seasons, reads sheet once, and continues after a season fails',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/app/admin/actions.ts'),'utf8');
 const action=source.slice(source.indexOf('export async function importAllActiveSeasonSalesAction'),source.indexOf('async function importSeasonSalesFromSheet('));
 const exports={},calls=[];let fetches=0,activeFilter=false,report;
 const rows=[{month:'2026-12'}];
 const client={from:()=>({select(){return this},eq(key,value){activeFilter=key==='is_active'&&value===true;return this},order:async()=>({data:[{id:'one',name:'Bir'},{id:'two',name:'İki'},{id:'three',name:'Üç'}]})})};
 vm.runInNewContext(ts.transpileModule(action,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,FormData,Error,requireAdminAccess:async()=>{},getRedirectTo:()=>'/admin/sezon-satislari',normalizeMonthInput:s=>s+'-01',createAdminClient:()=>client,fetchSeasonSalesSheetRows:async()=>{fetches++;return rows},importSeasonSalesFromSheet:async(data,cached)=>{calls.push([data.get('seasonId'),data.get('entryMonth')]);assert.equal(cached,rows);if(data.get('seasonId')==='two')throw Error('Veri yok');return 'Kaydedildi'},redirectWithMessage:(...args)=>{report=args}});
 const form=new FormData();form.set('seasonId','selected');form.set('entryMonth','2026-12');await exports.importAllActiveSeasonSalesAction(form);
 assert.equal(activeFilter,true);assert.equal(fetches,1);assert.equal(calls.length,3);assert.ok(calls.every(c=>c[1]==='2026-12'));assert.match(report[0],/2\/3/);assert.match(report[0],/İki: Veri yok/);assert.equal(report[1],'error');assert.equal(report[3].seasonId,'selected');
});
