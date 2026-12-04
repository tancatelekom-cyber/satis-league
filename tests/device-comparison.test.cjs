const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
function load(file,imports={},extra={}){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,URL,AbortSignal,Response,require:name=>imports[name],...extra});return exports;}
const market=load('src/lib/market-comparison.ts');
const product={key:'a',name:'IPHONE 15 128GB',brand:'APPLE',category:'AKILLI TELEFON',pk:50000,installments:[]};
const page='<h1>iPhone 15 128 GB</h1><div class="m-product-detail-features__title">Dahili Hafıza</div><div class="m-product-detail-features__text">128 GB</div><div class="m-product-detail-features__title">İşlemci</div><div class="m-product-detail-features__text"><b>A16</b> &amp; Bionic</div>';
const search='<script type="application/ld+json">'+JSON.stringify({'@type':'Product',name:'iPhone 15 128 GB',url:'https://www.turkcell.com.tr/pasaj/phones/iphone-15-128-gb',offers:{price:50000,priceCurrency:'TRY'}})+'</script>';
test('feature parser reads only structured fields and decodes text safely',()=>{
 const service=load('src/lib/device-comparison.ts',{'./market-comparison':market});
 const result=service.parseTurkcellSpecs(page+'<p>Unrelated promotion 999 GB</p>');
 assert.equal(result.title,'iPhone 15 128 GB');assert.equal(result.features.length,2);assert.equal(result.features[1].value,'A16 & Bionic');
 assert.equal(service.matchesComparisonProduct(product,'iPhone 15 Pro 128 GB'),false);
 assert.equal(service.matchesComparisonProduct(product,'iPhone 15 256 GB'),false);
 assert.equal(service.matchesComparisonProduct(product,'Yenilenmiş iPhone 15 128 GB'),false);
 assert.equal(service.matchesComparisonProduct(product,'iPhone 15 128 GB'),true);
 assert.equal(service.matchesComparisonProduct({...product,name:'REDMI NOTE 14 256GB',brand:'XIAOMI'},'Xiaomi Redmi Note 14 5G 256 GB'),false);
});
test('search uses model name but verifies capacity on product page',async()=>{
 const calls=[];const service=load('src/lib/device-comparison.ts',{'./market-comparison':market},{fetch:async url=>{calls.push(url);return {ok:true,text:async()=>calls.length===1?search:page};}});
 const result=await service.fetchTurkcellSpecs(product);assert.equal(result.status,'ok');assert.equal(result.features.length,2);assert.equal(new URL(calls[0]).searchParams.get('qx'),'iphone 15');
});
test('mismatched page and network failure never fabricate features',async()=>{
 let n=0;const service=load('src/lib/device-comparison.ts',{'./market-comparison':market},{fetch:async()=>({ok:true,text:async()=>++n===1?search:page.replace('iPhone 15 128 GB','iPhone 15 Pro 128 GB')})});
 const result=await service.fetchTurkcellSpecs(product);assert.equal(result.status,'unmatched');assert.equal(result.features.length,0);
 const blocked=load('src/lib/device-comparison.ts',{'./market-comparison':market},{fetch:async()=>({ok:false,status:403})});assert.equal((await blocked.fetchTurkcellSpecs(product)).status,'error');
});
test('API requires approval, two distinct current products, and excludes dealer costs',async()=>{
 const searchLib=load('src/lib/device-price-search.ts');
 let logged=true,approved=true;
 const client={auth:{getUser:async()=>({data:{user:logged?{id:'u'}:null}})},from:()=>({select:()=>({eq:()=>({single:async()=>({data:{approval:approved?'approved':'pending'}})})})})};
 const rows=['A','B'].map((name,i)=>({id:name,category:'AKILLI TELEFON',brand:'APPLE',productName:name,contractCashPrice:10000+i*1000,monthlyInstallment:0,installmentCount:0,dealerBonus:500,totalPayable:10000+i*1000}));
 const route=load('src/app/api/device-comparison/route.ts',{'@/lib/supabase/server':{createClient:async()=>client},'@/lib/device-price-list':{fetchDevicePriceRows:async()=>rows},'@/lib/device-price-search':searchLib,'@/lib/device-comparison':{isComparisonProductAllowed:()=>true,fetchComparisonSpecs:async()=>[{status:'unmatched',features:[]},{status:'unmatched',features:[]}]}});
 const keys=searchLib.groupDevicePrices(rows).map(g=>g.key);const req=value=>({json:async()=>value});
 logged=false;assert.equal((await route.POST(req({keys}))).status,401);
 logged=true;approved=false;assert.equal((await route.POST(req({keys}))).status,403);
 approved=true;assert.equal((await route.POST(req({keys:[keys[0],keys[0]]}))).status,400);
 assert.equal((await route.POST(req({keys:['not-current',keys[1]]}))).status,404);
 const response=await route.POST(req({keys}));assert.equal(response.status,200);const data=await response.json();assert.equal(data.products[0].pk,10000);assert.equal(JSON.stringify(data).includes('dealerBonus'),false);
});

test('excluded campaigns never enter comparison and Akakce reads only specification tables',()=>{
 const service=load('src/lib/device-comparison.ts',{'./market-comparison':market});
 for(const suffix of ['EGYG','segmented','BÖLGESEL']) assert.equal(service.isComparisonProductAllowed('IPHONE 15 '+suffix),false);
 assert.equal(service.isComparisonProductAllowed(product.name),true);
 const result=service.parseAkakceSpecs('<h1>iPhone 15 128 GB</h1><table class="graph_table"><tr><td>Fiyat</td><td>100</td></tr></table><table class="ppt"><tr><td>RAM</td><td>: &nbsp;6 GB</td></tr></table><table class="ppt"><tr><td>Ekran</td><td>: OLED</td></tr></table>');
 assert.equal(result.features.length,2);assert.equal(result.features[0].value,'6 GB');
});
test('fallback replaces both sources and never mixes successful partial results',async()=>{
 const second={...product,key:'b',name:'IPHONE 16 128GB'};
 let failSecond=false;
 const service=load('src/lib/device-comparison.ts',{'./market-comparison':market},{fetch:async url=>{
  if(url.includes('turkcell.com.tr')) return {ok:true,text:async()=>url.includes('qx=')?search:page};
  const isSecond=url.includes('16');
  return {ok:true,text:async()=>url.includes('/arama/')?`<a href="/cep-telefonu/en-ucuz-iphone-${isSecond?'16':'15'}-fiyati,123.html"><h3>iPhone ${isSecond?'16':'15'} 128 GB</h3></a>`:
    (isSecond&&failSecond?'':`<h1>iPhone ${isSecond?'16':'15'} 128 GB</h1><table class="ppt"><tr><td>RAM</td><td>: 8</td></tr><tr><td>Ekran</td><td>: 8</td></tr><tr><td>Kamera</td><td>: 8</td></tr><tr><td>Batarya</td><td>: 8</td></tr><tr><td>Depolama</td><td>: 8</td></tr></table>`)};
 }});
 let result=await service.fetchComparisonSpecs([product,second]);
 assert.equal(result.every(r=>r.source==='Akakçe'&&r.status==='ok'),true);
 failSecond=true;result=await service.fetchComparisonSpecs([product,second]);
 assert.equal(result.every(r=>r.features.length===0&&r.sourceUrl===null),true);
});

test('selects richer common source instead of stopping at one Turkcell field',()=>{
 const service=load('src/lib/device-comparison.ts',{'./market-comparison':market});
 const specs=(source,n)=>({status:'ok',source,sourceUrl:source,features:Array.from({length:n},(_,i)=>({name:'Field '+i,value:String(i)}))});
 const result=service.selectComparisonSpecs([product,product],[[specs('Turkcell',30),specs('Turkcell',1)],[specs('Akakçe',25),specs('Akakçe',20)]]);
 assert.equal(result.every(s=>s.source==='Akakçe'),true);
 assert.equal(service.selectComparisonSpecs([product,product],[[specs('Turkcell',1),specs('Turkcell',1)]]).every(s=>s.status==='unmatched'),true);
 const normalized=service.normalizeSpecFeatures([{name:'Dahili Hafıza',value:'128 GB'},{name:'RAM Kapasitesi',value:'6 GB'},{name:'Hafıza',value:'128 GB'}]);
 assert.equal(normalized.length,2);assert.equal(normalized[0].name,'RAM');assert.equal(normalized[1].name,'Depolama');
});
test('reads only matching product metadata and preserves explicit boolean features',()=>{
 const service=load('src/lib/device-comparison.ts',{'./market-comparison':market});
 const metadata=name=>({'@type':'ProductGroup',name,additionalProperty:[{name:'NFC',value:'Var'},{name:'Kablosuz şarj',value:'Yok'}]});
 const html='<h1>iPhone 15 128 GB</h1><script type="application/ld+json">'+JSON.stringify([metadata('iPhone 16 128 GB'),metadata('iPhone 15 128 GB')])+'</script>';
 const parsed=service.parseAkakceSpecs(html);assert.equal(parsed.features.length,2);assert.equal(parsed.features[1].value,'Yok');
});
