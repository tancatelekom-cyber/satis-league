const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),path=require('node:path');
function setup(rows){
 const source=fs.readFileSync(path.join(__dirname,'../src/app/admin/actions.ts'),'utf8');
 const action=source.slice(source.indexOf('export async function importSeasonSalesFromSheetAction'),source.indexOf('export async function updateStoreAction'));
 let saved;
 const tables={seasons:{id:'season',mode:'employee'},season_products:[{id:'product'}],profiles:[{id:'person',store_id:'store'}],season_sales_entries:[{target_profile_id:'old-person',target_store_id:null}]};
 const client={from(table){const query={select(){return this},eq(){return this},gte(){return this},lt(){return this},in(){return this},single(){return Promise.resolve({data:tables[table]})},then(resolve,reject){return Promise.resolve({data:tables[table]}).then(resolve,reject)}};return query}};
 const exports={};
 vm.runInNewContext(ts.transpileModule(action,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,FormData,requireAdminAccess:async()=>{},getRedirectTo:()=>'/admin/sezon-satislari',createAdminClient:()=>client,normalizeMonthInput:s=>s+'-01',getMonthRange:()=>({start:'2026-12-01',endExclusive:'2027-01-01',monthKey:'2026-12'}),fetchSeasonSalesSheetRows:async()=>rows,redirectWithMessage:message=>{throw Error(message)},persistSeasonTable:async(data,message)=>{saved={data,message}}});
 return {run:()=>{const form=new FormData();form.set('seasonId','season');form.set('entryMonth','2026-12');return exports.importSeasonSalesFromSheetAction(form)},saved:()=>saved};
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
