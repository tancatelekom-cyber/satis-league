import { randomUUID } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function saveSeasonTableBatch(client: SupabaseClient, form: FormData, seasonId: string, entryDate: string, monthStart: string, nextMonthStart: string) {
  const quantities = new Map<string, number>();
  const targets = new Set<string>();
  for (const [key, value] of form.entries()) {
    const match = key.match(/^qty__(.+?)__(.+)$/);
    if (!match) continue;
    const quantity = Number(String(value).trim() || "0");
    if (!Number.isSafeInteger(quantity) || quantity < 0) throw Error("Miktarlar sıfır veya pozitif tam sayı olmalıdır.");
    targets.add(match[1]); quantities.set(`${match[1]}__${match[2]}`, quantity);
  }
  const [seasonResult, productsResult, multiplierResult] = await Promise.all([
    client.from("seasons").select("mode, scoring").eq("id", seasonId).single(),
    client.from("season_products").select("id, name, base_points").eq("season_id", seasonId),
    client.from("season_store_multipliers").select("store_id, multiplier").eq("season_id", seasonId)
  ]);
  for (const result of [seasonResult, productsResult, multiplierResult]) if (result.error) throw Error(result.error.message);
  const season = seasonResult.data;
  if (!season || !productsResult.data?.length) throw Error("Sezon veya ürünler bulunamadı.");
  const profileStores = new Map<string, string | null>();
  if (season.mode === "employee") {
    const ids = [...targets];
    for (let offset = 0; offset < ids.length; offset += 200) {
      const result = await client.from("profiles").select("id, store_id").in("id", ids.slice(offset, offset + 200));
      if (result.error) throw Error(result.error.message);
      for (const profile of result.data ?? []) profileStores.set(profile.id, profile.store_id);
    }
  }
  type Entry = {id: string; product_id: string | null; target_profile_id: string | null; target_store_id: string | null; created_at: string};
  const entries: Entry[] = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await client.from("season_sales_entries").select("id, product_id, target_profile_id, target_store_id, created_at")
      .eq("season_id", seasonId).gte("entry_date", monthStart).lt("entry_date", nextMonthStart).order("id").range(offset, offset + 999);
    if (result.error) throw Error(result.error.message);
    entries.push(...(result.data ?? []));
    if ((result.data?.length ?? 0) < 1000) break;
  }
  const existing = new Map<string, Entry[]>();
  for (const entry of entries) {
    const target = season.mode === "employee" ? entry.target_profile_id : entry.target_store_id;
    const key = `${target}__${entry.product_id}`;
    existing.set(key, [...(existing.get(key) ?? []), entry]);
  }
  const multipliers = new Map((multiplierResult.data ?? []).map(row => [row.store_id, Number(row.multiplier ?? 1)]));
  const payloads = [];
  const removeIds: string[] = [];
  for (const target of targets) for (const product of productsResult.data) {
    const key = `${target}__${product.id}`;
    const quantity = quantities.get(key) ?? 0;
    const prior = existing.get(key) ?? [];
    if (!quantity) { removeIds.push(...prior.map(row => row.id)); continue; }
    if (season.mode === "employee" && !profileStores.has(target)) throw Error("Çalışan kaydı bulunamadı.");
    const storeId = season.mode === "employee" ? profileStores.get(target) : target;
    const rawScore = season.scoring === "points" ? quantity * Number(product.base_points ?? 1) : quantity;
    payloads.push({id: prior[0]?.id ?? randomUUID(), created_at: prior[0]?.created_at ?? new Date().toISOString(),
      season_id: seasonId, product_id: product.id, product_name: product.name, entry_date: entryDate,
      target_profile_id: season.mode === "employee" ? target : null, target_store_id: season.mode === "employee" ? null : target,
      quantity, raw_score: rawScore, score: rawScore * (multipliers.get(storeId) ?? 1), note: null});
    removeIds.push(...prior.slice(1).map(row => row.id));
  }
  for (let offset = 0; offset < payloads.length; offset += 200) {
    const result = await client.from("season_sales_entries").upsert(payloads.slice(offset, offset + 200), {onConflict: "id"});
    if (result.error) throw Error(`Tablo kaydedilemedi: ${result.error.message}`);
  }
  for (let offset = 0; offset < removeIds.length; offset += 200) {
    const result = await client.from("season_sales_entries").delete().eq("season_id", seasonId)
      .gte("entry_date", monthStart).lt("entry_date", nextMonthStart).in("id", removeIds.slice(offset, offset + 200));
    if (result.error) throw Error(`Eski kayıtlar temizlenemedi: ${result.error.message}`);
  }
}
