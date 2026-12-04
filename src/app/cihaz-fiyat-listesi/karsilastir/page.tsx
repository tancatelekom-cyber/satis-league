import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchDevicePriceRows } from "@/lib/device-price-list";
import { groupDevicePrices } from "@/lib/device-price-search";
import { DeviceComparison } from "@/components/device-comparison";
import { isComparisonProductAllowed, type ComparisonProduct } from "@/lib/device-comparison";
export const dynamic = "force-dynamic";
export default async function DeviceComparisonPage() {
 const client=await createClient(); const {data:{user}}=await client.auth.getUser();
 if(!user) redirect("/giris");
 const {data:profile}=await client.from("profiles").select("approval").eq("id",user.id).single();
 if(profile?.approval!=="approved")redirect("/hesabim");
 let products:ComparisonProduct[]=[],error="";
 try {products=groupDevicePrices(await fetchDevicePriceRows()).filter(group=>isComparisonProductAllowed(group.product.productName)).map(group=>({key:group.key,name:group.product.productName,brand:group.product.brand,category:group.product.category,pk:group.price,installments:group.installments.map(row=>({months:row.installmentCount,monthly:row.monthlyInstallment,total:row.totalPayable}))}));}
 catch {error="Cihaz fiyat listesi okunamadı. Lütfen sayfayı yenileyin.";}
 return <main><h1 className="page-title">2 Ürün Karşılaştır</h1><p className="page-subtitle">PK fiyatları, taksit seçenekleri ve teknik özellikleri yan yana inceleyin.</p><div className="device-mode-row"><a className="goal-mode-button" href="/cihaz-fiyat-listesi">Cihaz Fiyat Listesi</a><span className="goal-mode-button goal-mode-button-active">2 Ürün Karşılaştır</span></div>{error?<p role="alert">{error}</p>:<DeviceComparison products={products}/>}</main>;
}
