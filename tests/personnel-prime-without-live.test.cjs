const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
for(const file of ['src/app/hedef-gerceklesen/page.tsx','src/app/api/hedef-gerceklesen/personel-prim-hakedis-excel/route.ts']){
 test(file+': live bonuses do not enter personnel totals; production and accessory remain without deductions',()=>{
 const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const fn=ast.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text==='buildEmployeePrimeForecast');
 const primeExports={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/personnel-prime.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:primeExports});
 const exports={};
 vm.runInNewContext(ts.transpileModule(fn.getText(ast)+'\nexport {buildEmployeePrimeForecast};',{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,calculatePersonnelExtraPrime:primeExports.calculatePersonnelExtraPrime,
 isProductionPointCategory:t=>t==='Production',buildProductionRewardPlan:()=>({actualReward:1000,projectedReward:2000}),parseRewardValueNumber:Number,normalizeCategoryKey:t=>t,
 resolveAccessoryBase:(_,mode)=>mode==='actual'?500:1000,findLivePrimeAccessoryRate:()=>10,
 resolveMonthlyPrimeDeduction:()=>{throw Error("Personnel deduction must not run")}});
 const settings={personnelScales:{accessory:[{threshold:0,value:10}],sol:[],recontract:[],focus:[]},workedDays:10,totalDays:30,accessoryScaleRows:[],monthlyPrimeDeductionRules:[{categoryTitle:"Production",minimumValue:100,deductionPercent:100}]};
 const result=exports.buildEmployeePrimeForecast([{title:'Production'},{title:'AKSESUAR KARLILIK',actual:500,projectedActual:1000,children:[]}],[{actual:9000}],[],settings);
 assert.equal(result.totalCurrentReward,1050);
 assert.equal(result.totalProjectedReward,2100);
 const noLive=exports.buildEmployeePrimeForecast([{title:'Production'},{title:'AKSESUAR KARLILIK',actual:500,projectedActual:1000,children:[]}],[],[],settings);
 assert.equal(result.totalCurrentReward,noLive.totalCurrentReward);
 assert.equal(result.totalProjectedReward,noLive.totalProjectedReward);
 const completeSettings={...settings,personnelScales:{...settings.personnelScales,sol:[{threshold:1,value:200},{threshold:10,value:300}],recontract:[{threshold:40,value:800},{threshold:50,value:1250}],focus:[{threshold:5,value:250}]}};
 const complete=exports.buildEmployeePrimeForecast([{title:'Production'},{title:'AKSESUAR KARLILIK',actual:500,projectedActual:1000,children:[]},{title:'SOL',actual:9,projectedActual:10,children:[]},{title:'REKONTRATLAMA',actual:40,projectedActual:50,children:[]},{title:'TECNO- XİAOMİ',actual:5,projectedActual:8,children:[]}],[{actual:9000}],[],completeSettings);
 assert.equal(complete.totalCurrentReward,4900);
 assert.equal(complete.totalProjectedReward,8350);

 });
}
