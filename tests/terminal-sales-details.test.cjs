const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
function load(fetch){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/terminal-sales-details.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,fetch});return exports;}
function row(branch,category,model,id,focus='0',star='0'){const r=Array(50).fill('');r[0]=branch;r[2]=category;r[21]=model;r[47]=id;r[48]=focus;r[49]=star;return r;}
const csv=[Array(50).fill('header'),row('102.500.061','SMARTPHONE','Model "A", 128 GB','id-a','1','1'),row('102.500.061','SMARTPHONE','Model "A", 128 GB','id-a'),row('102.500.061','TABLET','Tablet X','id-a'),row('102.500.061','AKSESUAR','Watch','id-b'),row('102.500.062','SMARTPHONE','Other Phone','id-a'),row('102.500.062','SMARTPHONE','Private Phone','id-c')].map(r=>r.map(v=>'"'+v.replaceAll('"','""')+'"').join(',')).join('\n');
test('personnel AV is exact and models count rows, preserving escaped labels and AW/AX flags',()=>{
 const result=load().aggregateTerminalDetails(csv,{personnelIds:[' ID-A ']});
 assert.equal(result.models.SP.length,2);
 assert.equal(result.models.SP[0].model,'Model "A", 128 GB');
 assert.equal(result.models.SP[0].count,2);
 assert.equal(result.models.SP[0].focus,true);assert.equal(result.models.SP[0].star,true);
 assert.equal(result.models.TABLET[0].count,1);assert.equal(result.models.IOT.length,0);
 assert.equal(result.models.SP.some(r=>r.model==='Private Phone'),false);
});
test('store A includes all personnel only in matching branch and category C maps accessories to IOT',()=>{
 const result=load().aggregateTerminalDetails(csv,{storeCode:'61 ŞUBE'});
 assert.equal(result.models.SP.length,1);assert.equal(result.models.IOT[0].model,'Watch');
 assert.equal(result.models.SP[0].count,2);
 assert.equal(load().aggregateTerminalDetails(csv,{storeCode:'102.500.061'}).models.SP[0].count,2);
 assert.equal(load().aggregateTerminalDetails(csv,{personnelIds:[]}).models.SP.length,0);
 assert.equal(load().aggregateTerminalDetails(csv,{storeCode:''}).models.SP.length,0);
});
test('past months, annual and quarterly reports never fetch current-month data',async()=>{
 let calls=0;const service=load(async()=>{calls++;return {ok:true,text:async()=>csv};});
 for(const period of ['2026-11','2026','2026-Q4'])assert.equal(await service.fetchTerminalDetails(period,'2026-12',{personnelIds:['id-a']}),null);
 assert.equal(calls,0);
 const current=await service.fetchTerminalDetails('2026-12','2026-12',{personnelIds:['id-a']});
 assert.equal(calls,1);assert.equal(current.models.SP[0].count,2);
});
test('source failure returns a detail error without fabricating sales',async()=>{
 const service=load(async()=>({ok:false}));const result=await service.fetchTerminalDetails('2026-12','2026-12',{storeCode:'61 ŞUBE'});
 assert.ok(result.error);assert.equal(result.models.SP.length,0);
});

test('company details aggregate models across all branches without changing other scopes',()=>{
 const result=load().aggregateTerminalDetails(csv,{company:true});
 assert.equal(result.models.SP.reduce((sum,row)=>sum+row.count,0),4);
 assert.equal(result.models.TABLET[0].count,1);
 assert.equal(result.models.IOT[0].count,1);
 assert.equal(result.models.SP.find(row=>row.model==='Private Phone').count,1);
 assert.equal(load().aggregateTerminalDetails(csv,{personnelIds:['id-a']}).models.SP.some(row=>row.model==='Private Phone'),false);
});

test('company branch details use a single fetch and keep branches isolated',async()=>{
 let calls=0;const service=load(async()=>{calls++;return {ok:true,text:async()=>csv};});
 const result=await service.fetchTerminalDetails('2026-12','2026-12',{company:true,storeCodes:['61 ŞUBE','62 ŞUBE','63 ŞUBE']});
 assert.equal(calls,1);
 assert.equal(result.stores['61 ŞUBE'].models.SP.length,1);
 assert.equal(result.stores['61 ŞUBE'].models.SP[0].count,2);
 assert.equal(result.stores['62 ŞUBE'].models.SP.length,2);
 assert.equal(result.stores['62 ŞUBE'].models.IOT.length,0);
 assert.equal(result.stores['63 ŞUBE'].models.SP.length,0);
 assert.equal(result.models.SP.reduce((sum,row)=>sum+row.count,0),4);
});
