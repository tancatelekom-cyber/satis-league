const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
for(const file of ['src/app/hedef-gerceklesen/page.tsx','src/app/api/hedef-gerceklesen/personel-prim-hakedis-excel/route.ts']){
 test(file+': live bonuses do not enter personnel totals; production and accessory remain without deductions',()=>{
 const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const fn=ast.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text==='buildEmployeePrimeForecast');
 const exports={};
 vm.runInNewContext(ts.transpileModule(fn.getText(ast)+'\nexport {buildEmployeePrimeForecast};',{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,
 isProductionPointCategory:t=>t==='Production',buildProductionRewardPlan:()=>({actualReward:1000,projectedReward:2000}),parseRewardValueNumber:Number,normalizeCategoryKey:t=>t,
 resolveAccessoryBase:(_,mode)=>mode==='actual'?500:1000,findLivePrimeAccessoryRate:()=>10,
 resolveMonthlyPrimeDeduction:()=>{throw Error("Personnel deduction must not run")}});
 const settings={workedDays:10,totalDays:30,accessoryScaleRows:[],monthlyPrimeDeductionRules:[{categoryTitle:"Production",minimumValue:100,deductionPercent:100}]};
 const result=exports.buildEmployeePrimeForecast([{title:'Production'}],[{actual:9000}],[],settings);
 assert.equal(result.totalCurrentReward,1050);
 assert.equal(result.totalProjectedReward,2100);
 const noLive=exports.buildEmployeePrimeForecast([{title:'Production'}],[],[],settings);
 assert.equal(result.totalCurrentReward,noLive.totalCurrentReward);
 assert.equal(result.totalProjectedReward,noLive.totalProjectedReward);
 });
}
