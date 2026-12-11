const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),ts=require('typescript'),path=require('path');
const api={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/season-update-access.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:api});
test('season update shortcut is restricted to the approved designated account',()=>{
 assert.equal(api.canOpenSeasonUpdate('9d481c04-49b3-48de-8559-3e11185338bc','approved'),true);
 assert.equal(api.canOpenSeasonUpdate('another-admin','approved'),false);
 assert.equal(api.canOpenSeasonUpdate('9d481c04-49b3-48de-8559-3e11185338bc','pending'),false);
 assert.equal(api.canOpenSeasonUpdate('9d481c04-49b3-48de-8559-3e11185338bc',undefined),false);
});
