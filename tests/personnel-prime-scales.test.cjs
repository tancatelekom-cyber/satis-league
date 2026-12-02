const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const exportsPrime={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/personnel-prime.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsPrime});
const {parsePersonnelPrimeScales,calculatePersonnelExtraPrime:calculate}=exportsPrime;
const data=[Array(26).fill('0'),Array(26).fill(''),Array(26).fill(''),Array(26).fill(''),Array(26).fill(''),Array(26).fill('')];
for(const [row,col,value] of [[1,12,'20.000'],[1,13,'10%'],[2,12,'35.000'],[2,13,'15%'],[1,16,'1'],[1,17,'200'],[2,16,'10'],[2,17,'300'],[1,20,'40'],[1,21,'800'],[2,20,'50'],[2,21,'1.250'],[3,20,'60'],[3,21,'1800'],[4,20,'70'],[4,21,'3.000'],[5,20,'80'],[5,21,'5.000'],[1,24,'5'],[1,25,'250']])data[row][col]=value;
const scales=parsePersonnelPrimeScales(data);
const metric=(title,actual,projectedActual=actual)=>({title,actual,projectedActual,children:[]});
test('M/N selects thresholds using total profit, including installment profit, not target achievement',()=>{
 for(const [value,reward] of [[0,0],[19999,0],[20000,2000],[34999,3499.9],[35000,5250],[40000,6000]]){
  const result=calculate([{...metric('AKSESUAR KARLILIK',value),actualPercent:999,children:[metric('SEPETE TAKSİT',10000)]}],scales);
  assert.equal(result.accessory.currentReward,reward);
 }
});
test('Q/R and Y/Z multiply all achieved units by the reached tier, including month-end tier changes',()=>{
 const result=calculate([metric('SOL',9,10),metric('TECNO- XİAOMİ',4,5)],scales);
 assert.equal(result.sol.currentReward,1800);assert.equal(result.sol.projectedReward,3000);
 assert.equal(result.focus.currentReward,0);assert.equal(result.focus.projectedReward,1250);
 assert.equal(calculate([metric('TECNO- XİAOMİ',8)],scales).focus.currentReward,2000);
});
test('U/V pays fixed tier reward, not amount times reward',()=>{
 for(const [count,reward] of [[39,0],[40,800],[49,800],[50,1250],[60,1800],[70,3000],[80,5000],[100,5000]])assert.equal(calculate([metric('REKONTRATLAMA',count)],scales).recontract.currentReward,reward);
});
test('standalone SOL avoids counting activation SOL twice; missing and unprojected values remain safe',()=>{
 const activation={...metric('AKTİVASYON',20),children:[metric('TOPLAM SOL',10)]};
 assert.equal(calculate([metric('SOL',1),activation],scales).sol.currentReward,200);
 assert.equal(calculate([activation],scales).sol.currentReward,3000);
 assert.equal(calculate([metric('SOL',1,null)],scales).sol.projectedReward,200);
 assert.equal(calculate([],scales).accessory.currentReward,0);
});
test('daily needs move to the next percentage tier above forecast for every ordinary category',()=>{
 const need=exportsPrime.personnelDailyNeed;
 for(const [forecast,target] of [[100,100],[101,110],[110,120],[125,130],[210,220]]){
  const result=need({...metric('TERMINAL',50,forecast),target:100,projectedPercent:forecast},10,scales);
  assert.equal(result.referenceLabel,`%${target} Hedef`);
  assert.equal(result.dailyRequired,Math.ceil((target-50)/10));
 }
});
test('daily needs use the next configured reward tier and recognize the final tier',()=>{
 const need=exportsPrime.personnelDailyNeed;
 assert.equal(need({...metric('SOL',5,9),target:8,projectedPercent:112.5},5,scales).dailyRequired,1);
 assert.equal(need({...metric('SOL',5,10),target:8,projectedPercent:125},5,scales).referenceLabel,'En üst skaladasın');
 assert.equal(need({...metric('AKSESUAR KARLILIK',20000,30000),target:25000,projectedPercent:120},10,scales).dailyRequired,1500);
 assert.equal(need({...metric('REKONTRATLAMA',30,55),target:40,projectedPercent:137.5},10,scales).dailyRequired,3);
});

test('current focus device label earns per-unit reward without double counting legacy label',()=>{
 const current=metric('ODAK CİHAZLAR ( TECNO+XIAOMI)',8,10);
 const result=calculate([current,metric('TECNO- XİAOMİ',20)],scales);
 assert.equal(result.focus.currentBase,8);
 assert.equal(result.focus.currentReward,2000);
 assert.equal(result.focus.projectedReward,2500);
 assert.equal(calculate([metric(current.title,4,5)],scales).focus.currentReward,0);
 assert.equal(calculate([metric(current.title,4,5)],scales).focus.projectedReward,1250);
 assert.equal(calculate([metric('TECNO- XİAOMİ',5)],scales).focus.currentReward,1250);
});
