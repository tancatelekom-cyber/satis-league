const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
function load(fetch){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/personnel-product-summary.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,fetch});return exports;}
const headers=Array.from({length:24},(_,i)=>'Product '+i);headers[14]='TOPLAM AKTIVASYON';headers[21]='TOPLAM TERMINAL';headers[22]='PUAN';headers[23]='PERSONEL ID';
function row(id,quantity){const r=Array(24).fill('0');r[3]=quantity;r[14]='999';r[21]='888';r[22]='777';r[23]=id;return r;}
const csv=[headers,row('id-a','2'),row('id-b','90'),row('id-a','3')].map(r=>r.join(',')).join('\n');
test('only X-matched personnel counts are summed; total/point columns excluded',()=>{
 const result=load().summarizePersonnelProducts(csv,[' ID-A ']);
 assert.equal(result.length,17);assert.equal(result[0].quantity,5);
 assert.equal(result.some(r=>r.product.includes('TOPLAM')||r.product==='PUAN'),false);
 assert.equal(result[1].quantity,0);
 assert.equal(load().summarizePersonnelProducts(csv,[]).length,0);
 assert.equal(load().summarizePersonnelProducts(csv,['missing']).length,0);
});
test('missing ID avoids fetch; source failures become informational errors',async()=>{
 let calls=0;const service=load(async()=>{calls++;return {ok:false};});
 assert.equal((await service.fetchPersonnelProductSummary([])).rows.length,0);assert.equal(calls,0);
 assert.ok((await service.fetchPersonnelProductSummary(['id-a'])).error);assert.equal(calls,1);
});
test('invalid count is not silently shown as zero',()=>{
 assert.throws(()=>load().summarizePersonnelProducts([headers,row('id-a','error')].map(r=>r.join(',')).join('\n'),['id-a']));
});
