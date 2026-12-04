import { marketSearchUrl, matchesPhone, normalizePhone, parseMarketOffers, RETAILERS, isSmartphoneCategory } from "./market-comparison";
export type ComparisonProduct = { key: string; name: string; brand: string; category: string; pk: number | null; installments: { months: number; monthly: number; total: number }[] };
export type ProductSpecs = { status: "ok" | "unmatched" | "error"; title: string; sourceUrl: string | null; features: { name: string; value: string }[]; message?: string; source?: "Turkcell" | "Akakçe" };
export type DeviceComparisonResult = { products: [ComparisonProduct, ComparisonProduct]; specs: [ProductSpecs, ProductSpecs]; checkedAt: string };
const retailer = RETAILERS.find(item => item.id === "pasaj")!;
function plain(value: string) {
  return value.replace(/<[^>]*>/g, " ").replace(/&#x([\da-f]+);/gi, (_, n) => { const code = parseInt(n,16); return code <= 0x10ffff ? String.fromCodePoint(code) : ""; })
    .replace(/&#(\d+);/g, (_, n) => Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : "")
    .replace(/&nbsp;/gi," ").replace(/&quot;/gi,'"').replace(/&apos;/gi,"'").replace(/&amp;/gi,"&").replace(/\s+/g," ").trim();
}
export function matchesComparisonProduct(product: Pick<ComparisonProduct, "name" | "brand" | "category">, candidate: string) {
  if (isSmartphoneCategory(product.category)) {
    const requestedNetwork = normalizePhone(product.name).match(/\b[45]g\b/)?.[0];
    const candidateNetwork = normalizePhone(candidate).match(/\b[45]g\b/)?.[0];
    if(requestedNetwork !== candidateNetwork && (requestedNetwork || candidateNetwork)) return false;
    return matchesPhone(product.name, product.brand, candidate);
  }
  const normalize = (text: string) => normalizePhone(text).replace(/(\d)\s+(gb|tb|mm|mah|w)\b/g,"$1$2");
  const a = normalize(`${product.brand} ${product.name}`).split(" ").filter(token => !["egyg", "apple", "galaxy"].includes(token));
  const b = normalize(candidate).split(" ");
  if (!a.length || !a.every(token => b.includes(token))) return false;
  if (/\b(kilif|koruyucu|yenilenmis|ikinci el|teshir|refurbished)\b/.test(normalize(candidate))) return false;
  return ["pro","plus","max","ultra","lite","fe","se","mini","5g","4g"].every(token => a.includes(token) === b.includes(token));
}
export function parseTurkcellSpecs(html: string): { title: string; features: ProductSpecs["features"] } {
  const title = plain(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "");
  const map = new Map<string, { name: string; value: string }>();
  const pattern = /<div[^>]*class=["'][^"']*m-product-detail-features__title[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<div[^>]*class=["'][^"']*m-product-detail-features__text[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;
  for (const match of html.matchAll(pattern)) {
    const name = plain(match[1]), value = plain(match[2]);
    if (name && value) map.set(normalizePhone(name), { name, value });
  }
  return { title, features: [...map.values()] };
}
async function readHtml(url: string) {
  const parsed = new URL(url);
  if (parsed.origin !== retailer.origin || !parsed.pathname.startsWith("/pasaj/")) throw new Error("Invalid source");
  const response = await fetch(parsed.href, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6000), headers: { accept: "text/html", "accept-language": "tr-TR,tr;q=0.9" } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}
export async function fetchTurkcellSpecs(product: ComparisonProduct): Promise<ProductSpecs> {
  const empty = { title: product.name, sourceUrl: null, features: [] };
  try {
    const query = [...new Set(normalizePhone(`${product.brand} ${product.name}`).replace(/\b\d+\s*(?:gb|tb)\b/g, " ").split(/\s+/).filter(token => token && !["apple", "egyg", "ram"].includes(token)))].join(" ");
    const html = await readHtml(marketSearchUrl(retailer, query));
    const candidates = parseMarketOffers(html, retailer).filter(offer => matchesComparisonProduct(product, offer.title));
    const urls = [...new Set(candidates.map(offer => offer.url))].slice(0, 2);
    for (const url of urls) {
      const details = parseTurkcellSpecs(await readHtml(url));
      if (matchesComparisonProduct(product, details.title) && details.features.length) return { status: "ok", ...details, sourceUrl: url, source: "Turkcell" };
    }
    return { ...empty, status: "unmatched", message: "Bu model için doğrulanmış teknik özellik bulunamadı." };
  } catch {
    return { ...empty, status: "error", message: "Turkcell özellikleri şu anda alınamıyor. Yeniden deneyebilirsiniz." };
  }
}

export function isComparisonProductAllowed(name: string) {
  return !/\b(egyg|segmented|bolgesel)\b/.test(normalizePhone(name));
}
export function parseAkakceSpecs(html: string): { title: string; features: ProductSpecs["features"] } {
  const title = plain(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "");
  const table = [...html.matchAll(/<table\b[^>]*class=["']ppt["'][^>]*>([\s\S]*?)<\/table>/gi)].map(match=>match[1]).join("");
  const features: ProductSpecs["features"] = [];
  for (const row of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
    if(cells.length !== 2) continue;
    const name = plain(cells[0][1]), value = plain(cells[1][1]).replace(/^:\s*/, "");
    if(name && value) features.push({name, value});
  }
  // Structured properties include boolean features that are icons in the visible table.
  for (const script of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const visit = (node: unknown): void => {
        if(Array.isArray(node)) { node.forEach(visit); return; }
        if(!node || typeof node !== "object") return;
        const item = node as Record<string, unknown>;
        if(item["@graph"]) visit(item["@graph"]);
        if(!["Product", "ProductGroup"].includes(String(item["@type"])) || normalizePhone(String(item.name ?? "")) !== normalizePhone(title)) return;
        if(Array.isArray(item.additionalProperty)) for(const property of item.additionalProperty) {
          if(typeof property?.name !== "string" || !["string","number","boolean"].includes(typeof property.value)) continue;
          const name = plain(property.name), value = plain(String(property.value));
          if(name && value && !features.some(feature=>normalizePhone(feature.name)===normalizePhone(name))) features.push({name,value});
        }
      };
      visit(JSON.parse(script[1]));
    } catch { /* Invalid metadata must not replace verified table values. */ }
  }
  return {title, features};
}
async function readAkakce(url: string) {
  const parsed = new URL(url);
  if(parsed.origin !== "https://www.akakce.com" || parsed.username || parsed.password) throw Error("Invalid source");
  const response = await fetch(url, {cache:"no-store", redirect:"error", signal:AbortSignal.timeout(6000), headers:{"User-Agent":"Mozilla/5.0", accept:"text/html", "accept-language":"tr-TR,tr;q=0.9"}});
  if(!response.ok) throw Error(`HTTP ${response.status}`);
  return response.text();
}
export async function fetchAkakceSpecs(product: ComparisonProduct): Promise<ProductSpecs> {
  const empty = {title:product.name, sourceUrl:null, features:[], source:"Akakçe" as const};
  try {
    const html = await readAkakce(`https://www.akakce.com/arama/?q=${encodeURIComponent(product.name)}`);
    const urls = new Set<string>();
    for(const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      if(!/<h3\b/i.test(match[2]) || !matchesComparisonProduct(product,plain(match[2]))) continue;
      const url = new URL(plain(match[1]), "https://www.akakce.com");
      if(url.origin === "https://www.akakce.com" && /\/en-ucuz-[^/]+-fiyati,\d+\.html$/.test(url.pathname)) urls.add(url.href);
    }
    for(const url of [...urls].slice(0,2)) {
      const details = parseAkakceSpecs(await readAkakce(url));
      if(matchesComparisonProduct(product,details.title) && details.features.length) return {...details,status:"ok",sourceUrl:url,source:"Akakçe"};
    }
    return {...empty,status:"unmatched",message:"Bu model için doğrulanmış teknik özellik bulunamadı."};
  } catch { return {...empty,status:"error",message:"Akakçe özellikleri şu anda alınamıyor."}; }
}
const featureGroups: {name:string; aliases:string[]}[] = [
 {name:"Ekran boyutu",aliases:["ekran boyutu","ekran buyuklugu"]},
 {name:"Ekran teknolojisi",aliases:["ekran teknolojisi","ekran tipi"]},
 {name:"Ekran çözünürlüğü",aliases:["ekran cozunurlugu"]},
 {name:"Ekran yenileme hızı",aliases:["ekran yenileme hizi","yenileme hizi"]},
 {name:"İşlemci",aliases:["islemci","islemci modeli","yonga seti","chipset"]},
 {name:"İşlemci hızı",aliases:["islemci hizi"]},
 {name:"RAM",aliases:["ram","ram kapasitesi","ram bellek"]},
 {name:"Depolama",aliases:["dahili hafiza","dahili depolama","dahili depolama alani","hafiza","depolama"]},
 {name:"Arka kamera",aliases:["arka kamera","arka kamera cozunurlugu","kamera cozunurlugu"]},
 {name:"Ön kamera",aliases:["on kamera","on kamera cozunurlugu"]},
 {name:"Batarya kapasitesi",aliases:["batarya kapasitesi","pil kapasitesi"]},
 {name:"İşletim sistemi",aliases:["isletim sistemi"]},
 {name:"Mobil bağlantı",aliases:["mobil erisim teknolojisi","sebeke"]},
];
export function normalizeSpecFeatures(features: ProductSpecs["features"]): ProductSpecs["features"] {
 const map = new Map<string, {name:string;value:string}>();
 for(const feature of features) {
   const group = featureGroups.find(group=>group.aliases.includes(normalizePhone(feature.name)));
   const name = group?.name ?? feature.name;
   const key = normalizePhone(name);
   if(!map.has(key)) map.set(key,{name,value:feature.value});
 }
 const rank = (name:string) => {const index=featureGroups.findIndex(group=>group.name===name);return index<0?featureGroups.length:index;};
 return [...map.values()].sort((a,b)=>rank(a.name)-rank(b.name));
}
export function selectComparisonSpecs(products: ComparisonProduct[], pairs: ProductSpecs[][]): ProductSpecs[] {
 // Choose a complete source pair by its weaker product; never merge websites.
 const complete = pairs.filter(pair=>pair.length===products.length && pair.every(spec=>spec.status==="ok" && spec.features.length>=5));
 const score = (pair:ProductSpecs[]) => Math.min(...pair.map(spec=>normalizeSpecFeatures(spec.features).length));
 complete.sort((a,b)=>score(b)-score(a));
 if(complete[0]) return complete[0].map(spec=>({...spec,features:normalizeSpecFeatures(spec.features)}));
 return products.map(product=>({title:product.name,status:"unmatched",sourceUrl:null,features:[],message:"İki ürün için aynı kaynaktan yeterli teknik özellik doğrulanamadı. Fiyat karşılaştırmasını kullanabilirsiniz."}));
}
export async function fetchComparisonSpecs(products: ComparisonProduct[]): Promise<ProductSpecs[]> {
 const pairs = await Promise.all([
   Promise.all(products.map(fetchAkakceSpecs)),
   Promise.all(products.map(fetchTurkcellSpecs)),
 ]);
 return selectComparisonSpecs(products,pairs);
}
