import { createClient } from "@/lib/supabase/server";
import { fetchDevicePriceRows } from "@/lib/device-price-list";
import { groupDevicePrices } from "@/lib/device-price-search";
import { fetchComparisonSpecs, isComparisonProductAllowed, type ComparisonProduct } from "@/lib/device-comparison";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request: Request) {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return Response.json({error:"Oturum açmanız gerekiyor."},{status:401});
  const {data:profile} = await client.from("profiles").select("approval").eq("id",user.id).single();
  if (profile?.approval !== "approved") return Response.json({error:"Erişim yetkiniz yok."},{status:403});
  const body = await request.json().catch(()=>null);
  if (!Array.isArray(body?.keys) || body.keys.length !== 2 || body.keys.some((key: unknown)=>typeof key !== "string" || key.length > 1000) || body.keys[0] === body.keys[1]) return Response.json({error:"İki farklı ürün seçin."},{status:400});
  try {
    const groups = groupDevicePrices(await fetchDevicePriceRows());
    const products: ComparisonProduct[] = [];
    for (const key of body.keys) {
      const group = groups.find(item=>item.key===key);
      if (!group || !isComparisonProductAllowed(group.product.productName)) return Response.json({error:"Seçilen ürün güncel listede bulunamadı. Sayfayı yenileyin."},{status:404});
      products.push({key:group.key,name:group.product.productName,brand:group.product.brand,category:group.product.category,pk:group.price,installments:group.installments.map(row=>({months:row.installmentCount,monthly:row.monthlyInstallment,total:row.totalPayable}))});
    }
    const specs = await fetchComparisonSpecs(products);
    return Response.json({products,specs,checkedAt:new Date().toISOString()},{headers:{"Cache-Control":"private, no-store"}});
  } catch { return Response.json({error:"Güncel fiyat listesi okunamadı. Lütfen tekrar deneyin."},{status:502}); }
}
