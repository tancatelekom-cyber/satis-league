"use server";

import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAccess } from "@/lib/auth/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { localDateTimeToIso } from "@/lib/campaign-utils";
import { fetchSeasonSalesSheetRows } from "@/lib/season-sales-sheet";
import { syncTurkcellTariffs } from "@/lib/turkcell/tariff-sync";
import { isPasswordEmailConfigured, sendGeneratedPasswordEmail } from "@/lib/email";

const allowedAdminRedirects = new Set([
  "/admin",
  "/admin/sezonlar",
  "/admin/sezon-satislari",
  "/admin/kampanyalar",
  "/admin/tarifeler",
  "/admin/magazalar",
  "/admin/onaylar",
  "/admin/siralama"
]);

function getRedirectTo(formData: FormData) {
  const redirectTo = String(formData.get("redirectTo") ?? "/admin").trim();
  return allowedAdminRedirects.has(redirectTo) ? redirectTo : "/admin";
}

function generateTemporaryPassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!?#$";
  return Array.from(randomBytes(14), (byte) => alphabet[byte % alphabet.length]).join("");
}

function redirectWithMessage(
  message: string,
  type: "success" | "error" = "success",
  redirectTo = "/admin",
  extraParams?: Record<string, string>
) {
  const params = new URLSearchParams({ message, type });
  if (extraParams) {
    Object.entries(extraParams).forEach(([key, value]) => {
      if (value) {
        params.set(key, value);
      }
    });
  }
  redirect(`${redirectTo}?${params.toString()}`);
}

function normalizeMonthInput(rawValue: string) {
  const value = rawValue.trim();
  if (!value) {
    return null;
  }

  if (/^\d{4}-\d{2}$/.test(value)) {
    return `${value}-01`;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }

  return null;
}

function getMonthRange(monthDate: string) {
  const [year, month] = monthDate.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1));
  const next = new Date(Date.UTC(year, month, 1));

  return {
    start: start.toISOString().slice(0, 10),
    endExclusive: next.toISOString().slice(0, 10),
    monthKey: monthDate.slice(0, 7)
  };
}

function parseProducts(rawProducts: string) {
  return rawProducts
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const [name, points, unit] = line.split("|").map((part) => part.trim());

      return {
        name,
        base_points: Number(points || "1"),
        unit_label: unit || "adet",
        sort_order: index
      };
    })
    .filter((product) => product.name);
}

function parseSeasonProducts(rawProducts: string) {
  return rawProducts
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const parts = line.split("|").map((part) => part.trim());
      const [name, maybeCategory, maybePoints, maybeUnit] = parts;
      const hasCategory = parts.length >= 4;
      const category = hasCategory ? maybeCategory : "Genel";
      const points = hasCategory ? maybePoints : maybeCategory;
      const unit = hasCategory ? maybeUnit : maybePoints;

      return {
        name,
        category_name: category || "Genel",
        base_points: Number(points || "1"),
        unit_label: unit || "adet",
        sort_order: index
      };
    })
    .filter((product) => product.name);
}

async function parseStoreMultipliers(rawMultipliers: string) {
  const rows = rawMultipliers
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [storeName, multiplier] = line.split("|").map((part) => part.trim());
      return {
        storeName,
        multiplier: Number(multiplier || "1")
      };
    })
    .filter((row) => row.storeName);

  if (rows.length === 0) {
    return [];
  }

  const supabase = createAdminClient();
  const { data: stores } = await supabase.from("stores").select("id, name");
  const storeRows = stores ?? [];

  return rows.map((row) => {
    const matchedStore = storeRows.find(
      (store) => store.name.toLocaleLowerCase("tr-TR") === row.storeName.toLocaleLowerCase("tr-TR")
    );

    if (!matchedStore) {
      throw new Error(`Magaza bulunamadi: ${row.storeName}`);
    }

    return {
      store_id: matchedStore.id,
      multiplier: Number.isFinite(row.multiplier) ? row.multiplier : 1
    };
  });
}

function parseAllowedEntryProfileIds(formData: FormData) {
  return Array.from(
    new Set(
      formData
        .getAll("allowedEntryProfileIds")
        .map((value) => String(value ?? "").trim())
        .filter(Boolean)
    )
  );
}

type ParsedDuelParticipant =
  | {
      id: string | null;
      participant_mode: "profile";
      matchup_no: number;
      label: string;
      profile_id: string;
      sort_order: number;
      member_profile_ids: string[];
      winner_description: string | null;
      loser_description: string | null;
    }
  | {
      id: string | null;
      participant_mode: "group";
      matchup_no: number;
      label: string;
      profile_id: null;
      sort_order: number;
      member_profile_ids: string[];
      winner_description: string | null;
      loser_description: string | null;
    };

type ParsedDuelProduct = {
  id: string | null;
  name: string;
  base_points: number;
  unit_label: string;
  sort_order: number;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseDuelProducts(rawProducts: string): ParsedDuelProduct[] {
  let rows: Array<{ id?: unknown; name?: unknown; points?: unknown; unit?: unknown }>;

  try {
    rows = JSON.parse(rawProducts) as typeof rows;
  } catch {
    throw new Error("Duello urunleri okunamadi.");
  }

  if (!Array.isArray(rows)) {
    throw new Error("Duello urunleri gecersiz.");
  }

  return rows
    .map((row, index) => ({
      id: uuidPattern.test(String(row.id ?? "")) ? String(row.id) : null,
      name: String(row.name ?? "").trim(),
      base_points: Number(row.points ?? 1),
      unit_label: String(row.unit ?? "adet").trim() || "adet",
      sort_order: index
    }))
    .filter((row) => row.name && Number.isFinite(row.base_points));
}

async function parseDuelParticipants(rawParticipants: string) {
  let rows: Array<{
    id?: unknown;
    kind?: unknown;
    matchupNo?: unknown;
    profileId?: unknown;
    label?: unknown;
    memberIds?: unknown;
    winnerDescription?: unknown;
    loserDescription?: unknown;
  }>;

  try {
    rows = JSON.parse(rawParticipants) as typeof rows;
  } catch {
    throw new Error("Duello katilimcilari okunamadi.");
  }

  if (!Array.isArray(rows) || rows.length < 2) {
    throw new Error(
      "Duello icin en az bir eslesme tanimlamalisiniz. Ornek: Ahmet vs Mehmet veya Hasan vs Cem."
    );
  }

  const supabase = createAdminClient();
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, full_name, approval, is_on_leave")
    .eq("approval", "approved");

  const approvedProfileRows = (profiles ?? []).filter((profile) => !profile.is_on_leave);
  const profileMap = new Map(approvedProfileRows.map((profile) => [profile.id, profile]));

  const parsedRows = rows.map((row, index) => {
    const kind = String(row.kind ?? "");
    const matchupNo = Number(row.matchupNo ?? 1);
    const profileId = String(row.profileId ?? "").trim();
    const label = String(row.label ?? "").trim();
    const winnerDescription = String(row.winnerDescription ?? "").trim() || null;
    const loserDescription = String(row.loserDescription ?? "").trim() || null;

    if (!Number.isInteger(matchupNo) || matchupNo <= 0) {
      throw new Error("Duello eslesme numarasi gecersiz.");
    }

    if (kind === "PROFILE") {
      const matchedProfile = profileMap.get(profileId);

      if (!matchedProfile) {
        throw new Error(`Duello kisisi bulunamadi: ${profileId}`);
      }

      return {
        id: uuidPattern.test(String(row.id ?? "")) ? String(row.id) : null,
        participant_mode: "profile" as const,
        matchup_no: matchupNo,
        label: label || matchedProfile.full_name,
        profile_id: matchedProfile.id,
        sort_order: index,
        member_profile_ids: [matchedProfile.id],
        winner_description: winnerDescription,
        loser_description: loserDescription
      };
    }

    if (kind === "GROUP") {
      const memberProfileIds = Array.isArray(row.memberIds)
        ? row.memberIds.map((value) => String(value).trim()).filter(Boolean)
        : [];

      if (!label) {
        throw new Error("Duello grup adini bos birakamazsiniz.");
      }

      if (memberProfileIds.length === 0) {
        throw new Error(`Duello grubu icin uye secilmedi: ${label}`);
      }

      memberProfileIds.forEach((profileId) => {
        if (!profileMap.has(profileId)) {
          throw new Error(`Duello grup uyesi bulunamadi: ${profileId}`);
        }
      });

      return {
        id: uuidPattern.test(String(row.id ?? "")) ? String(row.id) : null,
        participant_mode: "group" as const,
        matchup_no: matchupNo,
        label,
        profile_id: null,
        sort_order: index,
        member_profile_ids: memberProfileIds,
        winner_description: winnerDescription,
        loser_description: loserDescription
      };
    }

    throw new Error("Duello katilimci tipi anlasilamadi.");
  });

  const matchupCounts = new Map<number, number>();
  parsedRows.forEach((participant) => {
    matchupCounts.set(
      participant.matchup_no,
      Number(matchupCounts.get(participant.matchup_no) ?? 0) + 1
    );
  });

  const invalidMatchup = Array.from(matchupCounts.entries()).find(([, count]) => count !== 2);

  if (invalidMatchup) {
    throw new Error(
      `Her eslesmede tam olarak iki taraf olmali. Eslesme ${invalidMatchup[0]} hatali.`
    );
  }

  return parsedRows;
}

async function calculateEmployeeSeasonSale(input: {
  seasonId: string;
  productId: string;
  targetProfileId: string;
  quantity: number;
}) {
  const supabase = createAdminClient();
  const [{ data: season }, { data: product }, { data: targetProfile }] =
    await Promise.all([
      supabase.from("seasons").select("mode, scoring").eq("id", input.seasonId).single(),
      supabase
        .from("season_products")
        .select("id, name, base_points")
        .eq("id", input.productId)
        .eq("season_id", input.seasonId)
        .single(),
      supabase.from("profiles").select("id, store_id").eq("id", input.targetProfileId).single()
    ]);

  if (!season || season.mode !== "employee" || !product || !targetProfile) {
    throw new Error("Bu sezon icin calisan satis girisi uygun degil.");
  }

  const { data: storeMultiplierRow } = targetProfile.store_id
    ? await supabase
        .from("season_store_multipliers")
        .select("multiplier")
        .eq("season_id", input.seasonId)
        .eq("store_id", targetProfile.store_id)
        .maybeSingle()
    : { data: null };

  const rawScore =
    season.scoring === "points" ? input.quantity * Number(product.base_points ?? 1) : input.quantity;
  const weightedScore = rawScore * Number(storeMultiplierRow?.multiplier ?? 1);

  return {
    productId: product.id,
    productName: product.name,
    rawScore,
    weightedScore
  };
}

async function calculateStoreSeasonSale(input: {
  seasonId: string;
  productId: string;
  targetStoreId: string;
  quantity: number;
}) {
  const supabase = createAdminClient();
  const [{ data: season }, { data: product }, { data: storeMultiplierRow }] = await Promise.all([
    supabase.from("seasons").select("mode, scoring").eq("id", input.seasonId).single(),
    supabase
      .from("season_products")
      .select("id, name, base_points")
      .eq("id", input.productId)
      .eq("season_id", input.seasonId)
      .single(),
    supabase
      .from("season_store_multipliers")
      .select("multiplier")
      .eq("season_id", input.seasonId)
      .eq("store_id", input.targetStoreId)
      .maybeSingle()
  ]);

  if (!season || season.mode !== "store" || !product) {
    throw new Error("Bu sezon icin magaza satis girisi uygun degil.");
  }

  const rawScore =
    season.scoring === "points" ? input.quantity * Number(product.base_points ?? 1) : input.quantity;
  const weightedScore = rawScore * Number(storeMultiplierRow?.multiplier ?? 1);

  return {
    productId: product.id,
    productName: product.name,
    rawScore,
    weightedScore
  };
}

async function calculateCampaignSaleForEntry(input: {
  campaignId: string;
  productId: string;
  actorProfileId: string;
  targetProfileId: string | null;
  targetStoreId: string | null;
  quantity: number;
}) {
  const supabase = createAdminClient();
  const [{ data: campaign }, { data: product }, { data: actorProfile }] = await Promise.all([
    supabase.from("campaigns").select("mode, scoring").eq("id", input.campaignId).single(),
    supabase
      .from("campaign_products")
      .select("id, name, base_points")
      .eq("id", input.productId)
      .eq("campaign_id", input.campaignId)
      .single(),
    supabase.from("profiles").select("id, store_id").eq("id", input.actorProfileId).single()
  ]);

  if (!campaign || !product || !actorProfile) {
    throw new Error("Kampanya satis kaydi yeniden hesaplanamadi.");
  }

  const multiplierStoreId = actorProfile.store_id ?? input.targetStoreId;
  const profileMultiplierTarget = input.targetProfileId ?? input.actorProfileId;

  const [{ data: storeMultiplierRow }, { data: profileMultiplierRow }] = await Promise.all([
    multiplierStoreId
      ? supabase
          .from("campaign_store_multipliers")
          .select("multiplier")
          .eq("campaign_id", input.campaignId)
          .eq("store_id", multiplierStoreId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("campaign_profile_multipliers")
      .select("multiplier")
      .eq("campaign_id", input.campaignId)
      .eq("profile_id", profileMultiplierTarget)
      .maybeSingle()
  ]);

  const storeMultiplier = Number(storeMultiplierRow?.multiplier ?? 1);
  const profileMultiplier = Number(profileMultiplierRow?.multiplier ?? 1);
  const rawScore =
    campaign.scoring === "points" ? input.quantity * Number(product.base_points ?? 1) : input.quantity;
  const weightedScore = rawScore * storeMultiplier * profileMultiplier;

  return {
    rawScore,
    weightedScore
  };
}

function refreshCampaignPages() {
  revalidatePath("/admin");
  revalidatePath("/kampanyalar");
  revalidatePath("/kampanyalar/duello", "layout");
  revalidatePath("/bildirimler");
  revalidatePath("/lig");
  revalidatePath("/magaza-vs-magaza");
}

async function broadcastNotification(input: {
  title: string;
  body: string;
  linkPath?: string;
  level?: string;
  profileIds?: string[];
}) {
  const supabase = createAdminClient();
  const profileIds =
    input.profileIds ??
    (
      await supabase
        .from("profiles")
        .select("id")
        .eq("approval", "approved")
    ).data?.map((row) => row.id) ??
    [];

  if (profileIds.length === 0) {
    return;
  }

  await supabase.from("notifications").insert(
    profileIds.map((profileId) => ({
      profile_id: profileId,
      title: input.title,
      body: input.body,
      level: input.level ?? "info",
      link_path: input.linkPath ?? null
    }))
  );
}

export async function createStoreAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const name = String(formData.get("name") ?? "").trim();
  const city = String(formData.get("city") ?? "").trim();
  const baseMultiplierValue = String(formData.get("baseMultiplier") ?? "1").trim();
  const baseMultiplier = Number(baseMultiplierValue || "1");

  if (!name) {
    redirectWithMessage("Magaza adi bos olamaz.", "error", redirectTo);
  }

  const { error } = await supabase.from("stores").insert({
    name,
    city: city || null,
    base_multiplier: Number.isFinite(baseMultiplier) ? baseMultiplier : 1,
    is_active: true
  });

  if (error) {
    redirectWithMessage(`Magaza eklenemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/admin");
  revalidatePath("/kayit");
  redirectWithMessage("Magaza basariyla eklendi.", "success", redirectTo);
}

export async function createSeasonAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const startDate = String(formData.get("startDate") ?? "").trim();
  const endDate = String(formData.get("endDate") ?? "").trim();
  const seasonProducts = parseSeasonProducts(String(formData.get("seasonProducts") ?? ""));
  const mode = String(formData.get("mode") ?? "employee");
  const scoring = String(formData.get("scoring") ?? "points");
  const rewardTitle = String(formData.get("rewardTitle") ?? "").trim();
  const rewardDetails = String(formData.get("rewardDetails") ?? "").trim();
  const rewardThresholdValueRaw = String(formData.get("rewardThresholdValue") ?? "").trim();
  const rewardFirst = String(formData.get("rewardFirst") ?? "").trim();
  const rewardSecond = String(formData.get("rewardSecond") ?? "").trim();
  const rewardThird = String(formData.get("rewardThird") ?? "").trim();
  const isActive = String(formData.get("isActive") ?? "") === "on";
  let storeMultipliers: Array<{ store_id: string; multiplier: number }> = [];
  const rewardThresholdValue = rewardThresholdValueRaw ? Number(rewardThresholdValueRaw) : null;

  if (!name || !startDate || !endDate) {
    redirectWithMessage("Sezon icin ad, baslangic ve bitis tarihleri zorunlu.", "error", redirectTo);
  }

  if (new Date(startDate).getTime() > new Date(endDate).getTime()) {
    redirectWithMessage("Sezon bitis tarihi baslangic tarihinden sonra olmali.", "error", redirectTo);
  }

  if (seasonProducts.length === 0) {
    redirectWithMessage("En az bir sezon urunu girmelisiniz.", "error", redirectTo);
  }

  try {
    storeMultipliers = await parseStoreMultipliers(
      String(formData.get("seasonStoreMultipliers") ?? "").trim()
    );
  } catch (error) {
    redirectWithMessage(error instanceof Error ? error.message : "Sezon magaza carpanlari okunamadi.", "error", redirectTo);
  }

  const { data: season, error } = await supabase
    .from("seasons")
    .insert({
      name,
      description: description || null,
      start_date: startDate,
      end_date: endDate,
      mode,
      scoring,
      season_products: seasonProducts.map((item) => item.name),
      reward_title: rewardTitle || null,
      reward_details: rewardDetails || null,
      reward_first: rewardFirst || null,
      reward_second: rewardSecond || null,
      reward_third: rewardThird || null,
      is_active: isActive
    })
    .select("id")
    .single();

  if (error || !season) {
    redirectWithMessage(`Sezon olusturulamadi: ${error?.message ?? "Bilinmeyen hata"}`, "error", redirectTo);
  }

  const seasonRow = season!;

  if (seasonProducts.length > 0) {
    const { error: productError } = await supabase.from("season_products").insert(
      seasonProducts.map((product) => ({
        ...product,
        season_id: seasonRow.id
      }))
    );

    if (productError) {
      redirectWithMessage(`Sezon urunleri eklenemedi: ${productError.message}`, "error", redirectTo);
    }
  }

  if (storeMultipliers.length > 0) {
    const { error: multiplierError } = await supabase.from("season_store_multipliers").insert(
      storeMultipliers.map((item) => ({
        ...item,
        season_id: seasonRow.id
      }))
    );

    if (multiplierError) {
      redirectWithMessage(`Sezon magaza carpanlari eklenemedi: ${multiplierError.message}`, "error", redirectTo);
    }
  }

  revalidatePath("/admin");
  revalidatePath("/lig");
  redirectWithMessage("Sezon basariyla olusturuldu.", "success", redirectTo);
}

export async function updateSeasonAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const seasonId = String(formData.get("seasonId") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const startDate = String(formData.get("startDate") ?? "").trim();
  const endDate = String(formData.get("endDate") ?? "").trim();
  const seasonProducts = parseSeasonProducts(String(formData.get("seasonProducts") ?? ""));
  const mode = String(formData.get("mode") ?? "employee");
  const scoring = String(formData.get("scoring") ?? "points");
  const rewardTitle = String(formData.get("rewardTitle") ?? "").trim();
  const rewardDetails = String(formData.get("rewardDetails") ?? "").trim();
  const rewardFirst = String(formData.get("rewardFirst") ?? "").trim();
  const rewardSecond = String(formData.get("rewardSecond") ?? "").trim();
  const rewardThird = String(formData.get("rewardThird") ?? "").trim();
  const isActive = String(formData.get("isActive") ?? "") === "on";
  let storeMultipliers: Array<{ store_id: string; multiplier: number }> = [];

  if (!seasonId || !name || !startDate || !endDate) {
    redirectWithMessage("Sezon guncelleme icin gerekli alanlar eksik.", "error", redirectTo);
  }

  if (new Date(startDate).getTime() > new Date(endDate).getTime()) {
    redirectWithMessage("Sezon bitis tarihi baslangic tarihinden sonra olmali.", "error", redirectTo);
  }

  if (seasonProducts.length === 0) {
    redirectWithMessage("En az bir sezon urunu girmelisiniz.", "error", redirectTo);
  }

  try {
    storeMultipliers = await parseStoreMultipliers(
      String(formData.get("seasonStoreMultipliers") ?? "").trim()
    );
  } catch (error) {
    redirectWithMessage(error instanceof Error ? error.message : "Sezon magaza carpanlari okunamadi.", "error", redirectTo);
  }

  const { error } = await supabase
    .from("seasons")
    .update({
      name,
      description: description || null,
      start_date: startDate,
      end_date: endDate,
      mode,
      scoring,
      season_products: seasonProducts.map((item) => item.name),
      reward_title: rewardTitle || null,
      reward_details: rewardDetails || null,
      reward_first: rewardFirst || null,
      reward_second: rewardSecond || null,
      reward_third: rewardThird || null,
      is_active: isActive
    })
    .eq("id", seasonId);

  if (error) {
    redirectWithMessage(`Sezon guncellenemedi: ${error.message}`, "error", redirectTo);
  }

  await supabase.from("season_products").delete().eq("season_id", seasonId);
  await supabase.from("season_store_multipliers").delete().eq("season_id", seasonId);

  if (seasonProducts.length > 0) {
    const { error: productError } = await supabase.from("season_products").insert(
      seasonProducts.map((product) => ({
        ...product,
        season_id: seasonId
      }))
    );

    if (productError) {
      redirectWithMessage(`Sezon urunleri guncellenemedi: ${productError.message}`, "error", redirectTo);
    }
  }

  if (storeMultipliers.length > 0) {
    const { error: multiplierError } = await supabase.from("season_store_multipliers").insert(
      storeMultipliers.map((item) => ({
        ...item,
        season_id: seasonId
      }))
    );

    if (multiplierError) {
      redirectWithMessage(`Sezon magaza carpanlari guncellenemedi: ${multiplierError.message}`, "error", redirectTo);
    }
  }

  revalidatePath("/admin");
  revalidatePath("/lig");
  redirectWithMessage("Sezon guncellendi.", "success", redirectTo);
}

export async function toggleSeasonStatusAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const seasonId = String(formData.get("seasonId") ?? "").trim();
  const currentValue = String(formData.get("isActive") ?? "false") === "true";

  if (!seasonId) {
    redirectWithMessage("Sezon secilemedi.", "error", redirectTo);
  }

  if (currentValue) {
    const { error } = await supabase.from("seasons").update({ is_active: false }).eq("id", seasonId);

    if (error) {
      redirectWithMessage(`Sezon pasife alinamadi: ${error.message}`, "error", redirectTo);
    }
  } else {
    const { error } = await supabase.from("seasons").update({ is_active: true }).eq("id", seasonId);

    if (error) {
      redirectWithMessage(`Sezon aktif yapilamadi: ${error.message}`, "error", redirectTo);
    }
  }

  revalidatePath("/admin");
  revalidatePath("/lig");
  redirectWithMessage(
    currentValue ? "Sezon pasife alindi." : "Sezon aktif yapildi. Diger sezonlar aktif kalabilir.",
    "success",
    redirectTo
  );
}

export async function deleteSeasonAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const seasonId = String(formData.get("seasonId") ?? "").trim();

  const { error } = await supabase.from("seasons").delete().eq("id", seasonId);

  if (error) {
    redirectWithMessage(`Sezon silinemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/admin");
  revalidatePath("/lig");
  redirectWithMessage("Sezon silindi.", "success", redirectTo);
}

export async function createSeasonEmployeeSaleAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const seasonId = String(formData.get("seasonId") ?? "").trim();
  const productId = String(formData.get("productId") ?? "").trim();
  const targetProfileId = String(formData.get("targetProfileId") ?? "").trim();
  const quantity = Number(String(formData.get("quantity") ?? "1"));
  const entryDate = String(formData.get("entryDate") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();

  if (!seasonId || !productId || !targetProfileId) {
    redirectWithMessage("Sezon satis girisi icin sezon, urun ve calisan secilmeli.", "error", redirectTo);
  }

  const [{ data: season }, { data: product }, { data: targetProfile }] =
    await Promise.all([
      supabase.from("seasons").select("mode, scoring").eq("id", seasonId).single(),
      supabase
        .from("season_products")
        .select("id, name, base_points")
        .eq("id", productId)
        .eq("season_id", seasonId)
        .single(),
      supabase.from("profiles").select("id, store_id").eq("id", targetProfileId).single()
    ]);

  if (!season || season.mode !== "employee" || !product || !targetProfile) {
    redirectWithMessage("Bu sezon icin calisan satis girisi uygun degil.", "error", redirectTo);
  }

  if (!Number.isFinite(quantity) || quantity <= 0) {
    redirectWithMessage("Miktar en az 1 olmali.", "error", redirectTo);
  }

  if (!entryDate) {
    redirectWithMessage("Satis tarihi secmelisiniz.", "error", redirectTo);
  }

  const safeTargetProfile = targetProfile!;
  const sale = await calculateEmployeeSeasonSale({
    seasonId,
    productId,
    targetProfileId,
    quantity
  });

  const { error } = await supabase.from("season_sales_entries").insert({
    season_id: seasonId,
    product_id: sale.productId,
    product_name: sale.productName,
    entry_date: entryDate,
    target_profile_id: targetProfileId,
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
    raw_score: sale.rawScore,
    score: sale.weightedScore,
    note: note || null
  });

  if (error) {
    redirectWithMessage(`Sezon calisan satisi eklenemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/admin");
  revalidatePath("/lig");
  redirectWithMessage("Sezon icin calisan satisi eklendi.", "success", redirectTo);
}

export async function createSeasonStoreSaleAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const seasonId = String(formData.get("seasonId") ?? "").trim();
  const productId = String(formData.get("productId") ?? "").trim();
  const targetStoreId = String(formData.get("targetStoreId") ?? "").trim();
  const quantity = Number(String(formData.get("quantity") ?? "1"));
  const entryDate = String(formData.get("entryDate") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();

  if (!seasonId || !productId || !targetStoreId) {
    redirectWithMessage("Sezon satis girisi icin sezon, urun ve magaza secilmeli.", "error", redirectTo);
  }

  const [{ data: season }, { data: product }, { data: storeMultiplierRow }] = await Promise.all([
    supabase.from("seasons").select("mode, scoring").eq("id", seasonId).single(),
    supabase
      .from("season_products")
      .select("id, name, base_points")
      .eq("id", productId)
      .eq("season_id", seasonId)
      .single(),
    supabase
      .from("season_store_multipliers")
      .select("multiplier")
      .eq("season_id", seasonId)
      .eq("store_id", targetStoreId)
      .maybeSingle()
  ]);

  if (!season || season.mode !== "store" || !product) {
    redirectWithMessage("Bu sezon icin magaza satis girisi uygun degil.", "error", redirectTo);
  }

  if (!Number.isFinite(quantity) || quantity <= 0) {
    redirectWithMessage("Miktar en az 1 olmali.", "error", redirectTo);
  }

  if (!entryDate) {
    redirectWithMessage("Satis tarihi secmelisiniz.", "error", redirectTo);
  }

  const sale = await calculateStoreSeasonSale({
    seasonId,
    productId,
    targetStoreId,
    quantity
  });

  const { error } = await supabase.from("season_sales_entries").insert({
    season_id: seasonId,
    product_id: sale.productId,
    product_name: sale.productName,
    entry_date: entryDate,
    target_store_id: targetStoreId,
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
    raw_score: sale.rawScore,
    score: sale.weightedScore,
    note: note || null
  });

  if (error) {
    redirectWithMessage(`Sezon magaza satisi eklenemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/admin");
  revalidatePath("/lig");
  redirectWithMessage("Sezon icin magaza satisi eklendi.", "success", redirectTo);
}

export async function updateSeasonSaleAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const saleId = String(formData.get("saleId") ?? "").trim();
  const seasonId = String(formData.get("seasonId") ?? "").trim();
  const productId = String(formData.get("productId") ?? "").trim();
  const targetProfileId = String(formData.get("targetProfileId") ?? "").trim();
  const targetStoreId = String(formData.get("targetStoreId") ?? "").trim();
  const quantity = Number(String(formData.get("quantity") ?? "1"));
  const rawEntryDate = String(formData.get("entryDate") ?? "").trim();
  const entryDate = normalizeMonthInput(rawEntryDate);
  const note = String(formData.get("note") ?? "").trim();

  if (!saleId || !seasonId || !productId || !entryDate || !Number.isFinite(quantity) || quantity <= 0) {
    redirectWithMessage("Sezon satis guncelleme alanlari eksik.", "error", redirectTo);
  }

  const { data: season } = await supabase
    .from("seasons")
    .select("mode")
    .eq("id", seasonId)
    .single();

  if (!season) {
    redirectWithMessage("Sezon bulunamadi.", "error", redirectTo);
  }

  const safeSeason = season!;
  const sale =
    safeSeason.mode === "employee"
      ? await calculateEmployeeSeasonSale({
          seasonId,
          productId,
          targetProfileId,
          quantity
        })
      : await calculateStoreSeasonSale({
          seasonId,
          productId,
          targetStoreId,
          quantity
        });

  const payload =
    safeSeason.mode === "employee"
      ? {
          product_id: sale.productId,
          product_name: sale.productName,
          target_profile_id: targetProfileId,
          target_store_id: null,
          entry_date: entryDate,
          quantity,
          raw_score: sale.rawScore,
          score: sale.weightedScore,
          note: note || null
        }
      : {
          product_id: sale.productId,
          product_name: sale.productName,
          target_profile_id: null,
          target_store_id: targetStoreId,
          entry_date: entryDate,
          quantity,
          raw_score: sale.rawScore,
          score: sale.weightedScore,
          note: note || null
        };

  const { error } = await supabase
    .from("season_sales_entries")
    .update(payload)
    .eq("id", saleId)
    .eq("season_id", seasonId);

  if (error) {
    redirectWithMessage(`Sezon satisi guncellenemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/admin");
  revalidatePath("/lig");
  redirectWithMessage("Sezon satisi guncellendi.", "success", redirectTo);
}

export async function deleteSeasonSaleAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const saleId = String(formData.get("saleId") ?? "").trim();

  if (!saleId) {
    redirectWithMessage("Silinecek sezon satisi secilemedi.", "error", redirectTo);
  }

  const { error } = await supabase.from("season_sales_entries").delete().eq("id", saleId);

  if (error) {
    redirectWithMessage(`Sezon satisi silinemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/admin");
  revalidatePath("/lig");
  redirectWithMessage("Sezon satisi silindi.", "success", redirectTo);
}

export async function saveSeasonTableRowAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const seasonId = String(formData.get("seasonId") ?? "").trim();
  const targetId = String(formData.get("targetId") ?? "").trim();
  const rawEntryMonth = String(formData.get("entryMonth") ?? "").trim();
  const entryDate = normalizeMonthInput(rawEntryMonth);

  if (!seasonId || !targetId || !entryDate) {
    redirectWithMessage("Tablo satirini kaydetmek icin sezon, hedef ve ay zorunlu.", "error", redirectTo);
  }

  const { start: monthStart, endExclusive: nextMonthStart, monthKey } = getMonthRange(entryDate!);

  const [{ data: season }, { data: products }] = await Promise.all([
    supabase.from("seasons").select("mode").eq("id", seasonId).single(),
    supabase
      .from("season_products")
      .select("id")
      .eq("season_id", seasonId)
      .order("sort_order")
  ]);

  if (!season || !products) {
    redirectWithMessage("Sezon veya urunler bulunamadi.", "error", redirectTo, { entryMonth: monthKey });
  }

  const safeSeason = season!;
  const targetType = safeSeason.mode === "employee" ? "employee" : "store";
  const { data: existingEntries } = await supabase
    .from("season_sales_entries")
    .select("id, product_id")
    .eq("season_id", seasonId)
    .gte("entry_date", monthStart)
    .lt("entry_date", nextMonthStart)
    .eq(targetType === "employee" ? "target_profile_id" : "target_store_id", targetId);
  const matchingEntries = ((existingEntries as Array<{ id: string; product_id: string | null }> | null) ?? []).filter(
    (entry) => entry.product_id
  );

  for (const product of products as Array<{ id: string }>) {
    const quantity = Number(String(formData.get(`qty__${product.id}`) ?? "0").trim() || "0");
    const productEntries = matchingEntries.filter((entry) => entry.product_id === product.id);

    if (quantity > 0) {
      const sale =
        targetType === "employee"
          ? await calculateEmployeeSeasonSale({
              seasonId,
              productId: product.id,
              targetProfileId: targetId,
              quantity
            })
          : await calculateStoreSeasonSale({
              seasonId,
              productId: product.id,
              targetStoreId: targetId,
              quantity
            });

      const payload =
        targetType === "employee"
          ? {
              season_id: seasonId,
              product_id: sale.productId,
              product_name: sale.productName,
              entry_date: entryDate,
              target_profile_id: targetId,
              target_store_id: null,
              quantity,
              raw_score: sale.rawScore,
              score: sale.weightedScore,
              note: null
            }
          : {
              season_id: seasonId,
              product_id: sale.productId,
              product_name: sale.productName,
              entry_date: entryDate,
              target_profile_id: null,
              target_store_id: targetId,
              quantity,
              raw_score: sale.rawScore,
              score: sale.weightedScore,
              note: null
            };

      if (productEntries.length > 0) {
        const [firstEntry, ...extraEntries] = productEntries;
        const { error: updateError } = await supabase
          .from("season_sales_entries")
          .update(payload)
          .eq("id", firstEntry.id);

        if (updateError) {
          redirectWithMessage(`Satir guncellenemedi: ${updateError.message}`, "error", redirectTo, {
            entryMonth: monthKey
          });
        }

        if (extraEntries.length > 0) {
          await supabase
            .from("season_sales_entries")
            .delete()
            .in(
              "id",
              extraEntries.map((entry) => entry.id)
            );
        }
      } else {
        const { error: insertError } = await supabase.from("season_sales_entries").insert(payload);

        if (insertError) {
          redirectWithMessage(`Satir eklenemedi: ${insertError.message}`, "error", redirectTo, {
            entryMonth: monthKey
          });
        }
      }
    } else if (productEntries.length > 0) {
      const { error: deleteError } = await supabase
        .from("season_sales_entries")
        .delete()
        .in(
          "id",
          productEntries.map((entry) => entry.id)
        );

      if (deleteError) {
        redirectWithMessage(`Eski satirlar silinemedi: ${deleteError.message}`, "error", redirectTo, {
          entryMonth: monthKey
        });
      }
    }
  }

  revalidatePath("/admin");
  revalidatePath("/lig");
  redirectWithMessage("Aylik tablo satiri kaydedildi.", "success", redirectTo, { entryMonth: monthKey });
}

export async function saveSeasonTableAction(formData: FormData) {
  await persistSeasonTable(formData);
}

async function persistSeasonTable(formData: FormData, successMessage = "Aylık sezon tablosu kaydedildi.", returnResult = false) {
  await requireAdminAccess();
  const fail = (...args: Parameters<typeof redirectWithMessage>): never => {
    if (returnResult) throw new Error(args[0]);
    redirectWithMessage(...args);
    throw new Error(args[0]);
  };
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const seasonId = String(formData.get("seasonId") ?? "").trim();
  const rawEntryMonth = String(formData.get("entryMonth") ?? "").trim();
  const entryDate = normalizeMonthInput(rawEntryMonth);

  if (!seasonId || !entryDate) {
    fail("Tabloyu kaydetmek icin sezon ve ay zorunlu.", "error", redirectTo);
  }

  const { start: monthStart, endExclusive: nextMonthStart, monthKey } = getMonthRange(entryDate!);
  const [{ data: season }, { data: products }] = await Promise.all([
    supabase.from("seasons").select("mode").eq("id", seasonId).single(),
    supabase.from("season_products").select("id").eq("season_id", seasonId).order("sort_order")
  ]);

  if (!season || !products) {
    fail("Sezon veya urunler bulunamadi.", "error", redirectTo, { entryMonth: monthKey });
  }

  const safeSeason = season!;
  const targetType = safeSeason.mode === "employee" ? "employee" : "store";
  const { data: existingEntries } = await supabase
    .from("season_sales_entries")
    .select("id, product_id, target_profile_id, target_store_id")
    .eq("season_id", seasonId)
    .gte("entry_date", monthStart)
    .lt("entry_date", nextMonthStart);

  const productIds = new Set((products as Array<{ id: string }>).map((product) => product.id));
  const targetIds = new Set<string>();

  Array.from(formData.keys()).forEach((key) => {
    const match = key.match(/^qty__(.+?)__(.+)$/);
    if (!match) {
      return;
    }

    const [, targetId, productId] = match;
    if (targetId && productIds.has(productId)) {
      targetIds.add(targetId);
    }
  });

  const matchingEntries =
    ((existingEntries as Array<{
      id: string;
      product_id: string | null;
      target_profile_id: string | null;
      target_store_id: string | null;
    }> | null) ?? []).filter((entry) => entry.product_id);

  for (const targetId of targetIds) {
    for (const product of products as Array<{ id: string }>) {
      const quantity = Number(String(formData.get(`qty__${targetId}__${product.id}`) ?? "0").trim() || "0");
      const productEntries = matchingEntries.filter((entry) => {
        const entryTargetId = targetType === "employee" ? entry.target_profile_id : entry.target_store_id;
        return entryTargetId === targetId && entry.product_id === product.id;
      });

      if (quantity > 0) {
        const sale =
          targetType === "employee"
            ? await calculateEmployeeSeasonSale({
                seasonId,
                productId: product.id,
                targetProfileId: targetId,
                quantity
              })
            : await calculateStoreSeasonSale({
                seasonId,
                productId: product.id,
                targetStoreId: targetId,
                quantity
              });

        const payload =
          targetType === "employee"
            ? {
                season_id: seasonId,
                product_id: sale.productId,
                product_name: sale.productName,
                entry_date: entryDate,
                target_profile_id: targetId,
                target_store_id: null,
                quantity,
                raw_score: sale.rawScore,
                score: sale.weightedScore,
                note: null
              }
            : {
                season_id: seasonId,
                product_id: sale.productId,
                product_name: sale.productName,
                entry_date: entryDate,
                target_profile_id: null,
                target_store_id: targetId,
                quantity,
                raw_score: sale.rawScore,
                score: sale.weightedScore,
                note: null
              };

        if (productEntries.length > 0) {
          const [firstEntry, ...extraEntries] = productEntries;
          const { error: updateError } = await supabase
            .from("season_sales_entries")
            .update(payload)
            .eq("id", firstEntry.id);

          if (updateError) {
            fail(`Tablo guncellenemedi: ${updateError.message}`, "error", redirectTo, {
              entryMonth: monthKey
            });
          }

          if (extraEntries.length > 0) {
            await supabase
              .from("season_sales_entries")
              .delete()
              .in(
                "id",
                extraEntries.map((entry) => entry.id)
              );
          }
        } else {
          const { error: insertError } = await supabase.from("season_sales_entries").insert(payload);

          if (insertError) {
            fail(`Tabloya eklenemedi: ${insertError.message}`, "error", redirectTo, {
              entryMonth: monthKey
            });
          }
        }
      } else if (productEntries.length > 0) {
        const { error: deleteError } = await supabase
          .from("season_sales_entries")
          .delete()
          .in(
            "id",
            productEntries.map((entry) => entry.id)
          );

        if (deleteError) {
          fail(`Eski ay verisi silinemedi: ${deleteError.message}`, "error", redirectTo, {
            entryMonth: monthKey
          });
        }
      }
    }
  }

  revalidatePath("/admin");
  revalidatePath("/lig");
  revalidatePath("/admin/sezon-satislari");
  if (returnResult) return successMessage;
  redirectWithMessage(successMessage, "success", redirectTo, { seasonId, entryMonth: monthKey });
}

export async function importSeasonSalesFromSheetAction(formData: FormData) {
  await requireAdminAccess();
  let message: string;
  let failed = false;
  try { message = (await importSeasonSalesFromSheet(formData))!; }
  catch (error) { failed = true; message = error instanceof Error ? error.message : "Sezon kaydedilemedi."; }
  redirectWithMessage(message, failed ? "error" : "success", getRedirectTo(formData), {
    seasonId: String(formData.get("seasonId") ?? ""), entryMonth: String(formData.get("entryMonth") ?? "")
  });
}

export async function importAllActiveSeasonSalesAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const entryMonth = String(formData.get("entryMonth") ?? "").trim();
  const seasonId = String(formData.get("seasonId") ?? "").trim();
  if (!normalizeMonthInput(entryMonth)) redirectWithMessage("Geçerli bir ay seçin.", "error", redirectTo);
  const {data: seasons, error} = await createAdminClient().from("seasons").select("id, name").eq("is_active", true).order("name");
  if (error) redirectWithMessage(`Aktif sezonlar okunamadı: ${error.message}`, "error", redirectTo, {seasonId, entryMonth});
  if (!seasons?.length) redirectWithMessage("Güncellenecek aktif sezon bulunamadı.", "error", redirectTo, {seasonId, entryMonth});
  let rows: Awaited<ReturnType<typeof fetchSeasonSalesSheetRows>>;
  try { rows = await fetchSeasonSalesSheetRows(); }
  catch (error) { redirectWithMessage(error instanceof Error ? error.message : "Google Sheet okunamadı.", "error", redirectTo, {seasonId, entryMonth}); }
  const results: string[] = [];
  let errors = 0;
  for (const season of seasons!) {
    const data = new FormData();
    data.set("seasonId", season.id); data.set("entryMonth", entryMonth); data.set("redirectTo", redirectTo);
    try {
      const result = await importSeasonSalesFromSheet(data, rows!);
      results.push(`${season.name}: ${result}`);
    } catch (error) {
      errors++;
      results.push(`${season.name}: ${error instanceof Error ? error.message : "Kayıt tamamlanamadı."}`);
    }
  }
  redirectWithMessage(`${entryMonth} — ${seasons!.length - errors}/${seasons!.length} aktif sezon güncellendi. ${results.join(" | ")}`, errors ? "error" : "success", redirectTo, {seasonId, entryMonth});
}

async function importSeasonSalesFromSheet(formData: FormData, cachedRows?: Awaited<ReturnType<typeof fetchSeasonSalesSheetRows>>) {
  const fail = (...args: Parameters<typeof redirectWithMessage>): never => { throw new Error(args[0]); };
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const seasonId = String(formData.get("seasonId") ?? "").trim();
  const rawEntryMonth = String(formData.get("entryMonth") ?? "").trim();
  const entryDate = normalizeMonthInput(rawEntryMonth);

  if (!seasonId || !entryDate) {
    fail("Sheet'ten veri cekmek icin sezon ve ay secin.", "error", redirectTo);
  }

  const { start: monthStart, endExclusive: nextMonthStart, monthKey } = getMonthRange(entryDate!);

  const [{ data: season }, { data: products }] = await Promise.all([
    supabase.from("seasons").select("id, mode").eq("id", seasonId).single(),
    supabase
      .from("season_products")
      .select("id")
      .eq("season_id", seasonId)
  ]);

  if (!season || !products) {
    fail("Secili sezon veya urunleri bulunamadi.", "error", redirectTo, {
      seasonId,
      entryMonth: monthKey
    });
  }

  let sheetRows: Awaited<ReturnType<typeof fetchSeasonSalesSheetRows>> = [];
  try {
    sheetRows = cachedRows ?? await fetchSeasonSalesSheetRows();
  } catch (error) {
    fail(
      error instanceof Error ? error.message : "Google Sheet verisi okunamadi.",
      "error",
      redirectTo,
      {
        seasonId,
        entryMonth: monthKey
      }
    );
  }

  const relevantRows = sheetRows.filter((row) => {
    const normalizedMonth = normalizeMonthInput(row.month);
    return row.seasonId === seasonId && normalizedMonth?.slice(0, 7) === monthKey;
  });

  if (relevantRows.length === 0) {
    fail("Secili sezon ve ay icin Google Sheet'te aktarilacak veri bulunamadi.", "error", redirectTo, {
      seasonId,
      entryMonth: monthKey
    });
  }

  const productIdSet = new Set((products as Array<{ id: string }>).map((product) => product.id));
  const sourceProfileIds = Array.from(new Set(relevantRows.map((row) => row.profileId)));
  const { data: sourceProfiles } = sourceProfileIds.length
    ? await supabase.from("profiles").select("id, full_name, store_id").in("id", sourceProfileIds)
    : { data: [] as Array<{ id: string; full_name: string; store_id: string | null }> };

  const profileMap = new Map(
    (((sourceProfiles as Array<{ id: string; full_name: string; store_id: string | null }> | null) ?? [])).map(
      (profile) => [profile.id, profile]
    )
  );

  const groupedQuantities = new Map<string, { targetId: string; productId: string; quantity: number }>();
  let skippedMissingProfile = 0;
  let skippedMissingStore = 0;
  let skippedMissingProduct = 0;

  relevantRows.forEach((row) => {
    if (!productIdSet.has(row.productId)) {
      skippedMissingProduct += 1;
      return;
    }

    const profile = profileMap.get(row.profileId);
    if (!profile) {
      skippedMissingProfile += 1;
      return;
    }

    const targetId =
      season!.mode === "employee"
        ? profile.id
        : profile.store_id;

    if (!targetId) {
      skippedMissingStore += 1;
      return;
    }

    const key = `${targetId}__${row.productId}`;
    const current = groupedQuantities.get(key);
    groupedQuantities.set(key, {
      targetId,
      productId: row.productId,
      quantity: Number(current?.quantity ?? 0) + Number(row.value ?? 0)
    });
  });

  if (groupedQuantities.size === 0) {
    fail("Sheet satırları sezon ürünleri ve kişilerle eşleşmedi. Mevcut kayıtlar değiştirilmedi.", "error", redirectTo, {seasonId, entryMonth: monthKey});
  }

  const { data: previousRows, error: previousError } = await supabase
    .from("season_sales_entries")
    .select("target_profile_id, target_store_id")
    .eq("season_id", seasonId)
    .gte("entry_date", monthStart)
    .lt("entry_date", nextMonthStart);
  if (previousError) {
    fail(`Mevcut ay kayıtları okunamadı: ${previousError.message}`, "error", redirectTo, {seasonId, entryMonth: monthKey});
  }
  const targetIds = new Set([...groupedQuantities.values()].map(row => row.targetId));
  for (const row of previousRows ?? []) {
    const targetId = season!.mode === "employee" ? row.target_profile_id : row.target_store_id;
    if (targetId) targetIds.add(targetId);
  }
  const tableData = new FormData();
  tableData.set("redirectTo", redirectTo);
  tableData.set("seasonId", seasonId);
  tableData.set("entryMonth", monthKey);
  for (const targetId of targetIds) {
    for (const productId of productIdSet) {
      tableData.set(`qty__${targetId}__${productId}`, String(groupedQuantities.get(`${targetId}__${productId}`)?.quantity ?? 0));
    }
  }
  const skipped = skippedMissingProfile + skippedMissingStore + skippedMissingProduct;
  return persistSeasonTable(tableData,
    `Google Sheet verileri çekildi ve aylık tablo kaydedildi. ${relevantRows.length} satır okundu.${skipped ? ` ${skipped} eşleşmeyen satır atlandı.` : ""}`, true
  );
}

export async function updateStoreAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const city = String(formData.get("city") ?? "").trim();
  const baseMultiplier = Number(String(formData.get("baseMultiplier") ?? "1").trim());

  if (!id || !name) {
    redirectWithMessage("Magaza guncelleme icin gerekli alanlar eksik.", "error", redirectTo);
  }

  const { error } = await supabase
    .from("stores")
    .update({
      name,
      city: city || null,
      base_multiplier: Number.isFinite(baseMultiplier) ? baseMultiplier : 1
    })
    .eq("id", id);

  if (error) {
    redirectWithMessage(`Magaza guncellenemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/admin");
  revalidatePath("/kayit");
  redirectWithMessage("Magaza bilgileri guncellendi.", "success", redirectTo);
}

export async function toggleStoreStatusAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const id = String(formData.get("id") ?? "");
  const currentValue = String(formData.get("isActive") ?? "true") === "true";

  const { error } = await supabase
    .from("stores")
    .update({ is_active: !currentValue })
    .eq("id", id);

  if (error) {
    redirectWithMessage(`Magaza durumu degistirilemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/admin");
  revalidatePath("/kayit");
  redirectWithMessage(currentValue ? "Magaza pasif yapildi." : "Magaza tekrar aktif edildi.", "success", redirectTo);
}

export async function updateApprovalAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const profileId = String(formData.get("profileId") ?? "");
  const approval = String(formData.get("approval") ?? "pending");

  const { data: currentProfile } = await supabase
    .from("profiles")
    .select("approval, full_name")
    .eq("id", profileId)
    .single();

  const { error } = await supabase
    .from("profiles")
    .update({ approval })
    .eq("id", profileId);

  if (error) {
    redirectWithMessage(`Kullanici guncellenemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/admin");
  revalidatePath("/hesabim");
  revalidatePath("/bildirimler");
  revalidatePath("/");
  revalidatePath("/kampanyalar");
  revalidatePath("/lig");

  const wasApproved = currentProfile?.approval === "approved";
  const isApproved = approval === "approved";
  const isPassiveChange = wasApproved && approval === "rejected";

  await broadcastNotification({
    title: isApproved ? "Hesabiniz aktif edildi" : isPassiveChange ? "Hesabiniz pasife alindi" : "Kayit durumunuz guncellendi",
    body:
      isApproved
        ? "Admin kaydinizi onayladi. Artik kampanyalara girip skor toplayabilirsiniz."
        : isPassiveChange
          ? "Hesabiniz pasife alindi. Sisteme girisiniz sinirlandirildi."
          : "Kayit talebiniz admin tarafinda reddedildi. Gerekirse yeni kayit acabilirsiniz.",
    linkPath: isApproved ? "/" : "/hesabim",
    level: isApproved ? "success" : "warning",
    profileIds: [profileId]
  });

  redirectWithMessage(
    isApproved ? "Kullanici aktif edildi." : isPassiveChange ? "Kullanici pasife alindi." : "Kullanici reddedildi."
  , "success", redirectTo);
}

export async function updateManagedProfileAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const profileId = String(formData.get("profileId") ?? "");
  const fullName = String(formData.get("fullName") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const phone = String(formData.get("phone") ?? "").trim();
  const role = String(formData.get("role") ?? "employee");
  const approval = String(formData.get("approval") ?? "pending");
  const storeId = String(formData.get("storeId") ?? "").trim();
  const isOnLeave = String(formData.get("isOnLeave") ?? "") === "on";

  if (!profileId || !fullName || !email) {
    redirectWithMessage("Ad soyad ve mail alani zorunlu.", "error", redirectTo);
  }

  if (!["employee", "manager", "management", "admin"].includes(role)) {
    redirectWithMessage("Gecersiz kullanici rolu secildi.", "error", redirectTo);
  }

  if (!["pending", "approved", "rejected"].includes(approval)) {
    redirectWithMessage("Gecersiz kullanici durumu secildi.", "error", redirectTo);
  }

  const { data: currentProfile, error: currentProfileError } = await supabase
    .from("profiles")
    .select("email")
    .eq("id", profileId)
    .single();

  if (currentProfileError) {
    redirectWithMessage(`Kullanici okunamadi: ${currentProfileError.message}`, "error", redirectTo);
  }

  if (currentProfile?.email !== email) {
    const { error: authError } = await supabase.auth.admin.updateUserById(profileId, {
      email,
      user_metadata: { full_name: fullName }
    });

    if (authError) {
      redirectWithMessage(`Auth maili guncellenemedi: ${authError.message}`, "error", redirectTo);
    }
  } else {
    await supabase.auth.admin.updateUserById(profileId, {
      user_metadata: { full_name: fullName }
    });
  }

  const { error } = await supabase
    .from("profiles")
    .update({
      full_name: fullName,
      email,
      phone: phone || null,
      role,
      approval,
      store_id: storeId || null,
      is_on_leave: isOnLeave
    })
    .eq("id", profileId);

  if (error) {
    redirectWithMessage(`Kullanici bilgileri guncellenemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/admin");
  revalidatePath("/admin/onaylar");
  revalidatePath("/hesabim");
  revalidatePath("/");
  redirectWithMessage("Kullanici bilgileri guncellendi.", "success", redirectTo);
}

export async function generateAndSendPasswordAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const profileId = String(formData.get("profileId") ?? "");

  if (!profileId) {
    redirectWithMessage("Sifre olusturulacak kullanici bulunamadi.", "error", redirectTo);
  }

  if (!isPasswordEmailConfigured()) {
    redirectWithMessage("Yeni sifre maili icin RESEND_API_KEY ortam degiskeni tanimli olmali.", "error", redirectTo);
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, full_name, email")
    .eq("id", profileId)
    .single();

  if (profileError || !profile?.email) {
    redirectWithMessage(`Kullanici maili okunamadi: ${profileError?.message ?? "mail yok"}`, "error", redirectTo);
  }

  const safeProfile = profile as { email: string; full_name: string };
  const password = generateTemporaryPassword();
  const { error: authError } = await supabase.auth.admin.updateUserById(profileId, {
    password
  });

  if (authError) {
    redirectWithMessage(`Yeni sifre atanamadi: ${authError.message}`, "error", redirectTo);
  }

  try {
    await sendGeneratedPasswordEmail({
      to: safeProfile.email,
      fullName: safeProfile.full_name,
      password
    });
  } catch (error) {
    redirectWithMessage(
      `Sifre guncellendi fakat mail gonderilemedi: ${error instanceof Error ? error.message : "bilinmeyen hata"}`,
      "error",
      redirectTo
    );
  }

  redirectWithMessage("Yeni sifre uretildi ve kullanicinin mail adresine gonderildi.", "success", redirectTo);
}

export async function setManagedProfilePasswordAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const profileId = String(formData.get("profileId") ?? "");
  const password = String(formData.get("newPassword") ?? "").trim();
  const shouldSendEmail = String(formData.get("sendEmail") ?? "") === "on";

  if (!profileId) {
    redirectWithMessage("Sifresi degistirilecek kullanici bulunamadi.", "error", redirectTo);
  }

  if (password.length < 8) {
    redirectWithMessage("Yeni sifre en az 8 karakter olmali.", "error", redirectTo);
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, full_name, email")
    .eq("id", profileId)
    .single();

  if (profileError || !profile?.email) {
    redirectWithMessage(`Kullanici maili okunamadi: ${profileError?.message ?? "mail yok"}`, "error", redirectTo);
  }

  const safeProfile = profile as { email: string; full_name: string };
  const { error: authError } = await supabase.auth.admin.updateUserById(profileId, {
    password
  });

  if (authError) {
    redirectWithMessage(`Sifre degistirilemedi: ${authError.message}`, "error", redirectTo);
  }

  if (shouldSendEmail) {
    if (!isPasswordEmailConfigured()) {
      redirectWithMessage(
        "Sifre degisti fakat mail gonderilemedi: RESEND_API_KEY ortam degiskeni tanimli olmali.",
        "error",
        redirectTo
      );
    }

    try {
      await sendGeneratedPasswordEmail({
        to: safeProfile.email,
        fullName: safeProfile.full_name,
        password
      });
    } catch (error) {
      redirectWithMessage(
        `Sifre degisti fakat mail gonderilemedi: ${error instanceof Error ? error.message : "bilinmeyen hata"}`,
        "error",
        redirectTo
      );
    }
  }

  redirectWithMessage(
    shouldSendEmail ? "Yeni sifre kaydedildi ve kullanicinin mail adresine gonderildi." : "Yeni sifre kaydedildi.",
    "success",
    redirectTo
  );
}

export async function createCampaignAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const mode = String(formData.get("mode") ?? "employee");
  const scoring = String(formData.get("scoring") ?? "points");
  const startAtInput = String(formData.get("startAt") ?? "").trim();
  const endAtInput = String(formData.get("endAt") ?? "").trim();
  const rewardTitle = String(formData.get("rewardTitle") ?? "").trim();
  const rewardDetails = String(formData.get("rewardDetails") ?? "").trim();
  const rewardThresholdValueRaw = String(formData.get("rewardThresholdValue") ?? "").trim();
  const rewardFirst = String(formData.get("rewardFirst") ?? "").trim();
  const rewardSecond = String(formData.get("rewardSecond") ?? "").trim();
  const rewardThird = String(formData.get("rewardThird") ?? "").trim();
  const productsText = String(formData.get("products") ?? "").trim();
  const storeMultipliersText = String(formData.get("storeMultipliers") ?? "").trim();
  const allowedEntryProfileIds = parseAllowedEntryProfileIds(formData);
  const products = parseProducts(productsText);
  const startAt = localDateTimeToIso(startAtInput);
  const endAt = localDateTimeToIso(endAtInput);
  const startDate = startAtInput.slice(0, 10);
  const endDate = endAtInput.slice(0, 10);
  let storeMultipliers: Array<{ store_id: string; multiplier: number }> = [];
  const rewardThresholdValue = rewardThresholdValueRaw ? Number(rewardThresholdValueRaw) : null;

  if (!name || !startAt || !endAt) {
    redirectWithMessage("Kampanya icin ad, baslangic ve bitis zamani zorunlu.", "error", redirectTo);
  }

  if (products.length === 0) {
    redirectWithMessage("En az bir kampanya urunu girmelisiniz.", "error", redirectTo);
  }

  if (new Date(startAt).getTime() >= new Date(endAt).getTime()) {
    redirectWithMessage("Bitis zamani baslangic zamanindan sonra olmali.", "error", redirectTo);
  }

  if (rewardThresholdValueRaw && (!Number.isFinite(rewardThresholdValue) || Number(rewardThresholdValue) <= 0)) {
    redirectWithMessage("Odul esigi sifirdan buyuk bir adet veya puan olmali.", "error", redirectTo);
  }

  try {
    storeMultipliers = await parseStoreMultipliers(storeMultipliersText);
  } catch (error) {
    redirectWithMessage(error instanceof Error ? error.message : "Magaza carpanlari okunamadi.", "error", redirectTo);
  }

  const { data: campaign, error: campaignError } = await supabase
    .from("campaigns")
    .insert({
      name,
      description: description || null,
      mode,
      scoring,
      start_date: startDate,
      end_date: endDate,
      start_at: startAt,
      end_at: endAt,
      reward_title: rewardTitle || null,
      reward_details: rewardDetails || null,
      reward_threshold_value: rewardThresholdValue,
      reward_first: rewardFirst || null,
      reward_second: rewardSecond || null,
      reward_third: rewardThird || null,
      is_active: true
    })
    .select("id")
    .single();

  if (campaignError || !campaign) {
    redirectWithMessage(`Kampanya olusturulamadi: ${campaignError?.message ?? "Bilinmeyen hata"}`, "error", redirectTo);
    return;
  }

  const campaignId = campaign?.id;

  if (!campaignId) {
    redirectWithMessage("Kampanya kimligi alinamadi.", "error", redirectTo);
  }

  if (storeMultipliers.length > 0) {
    const { error: multiplierError } = await supabase
      .from("campaign_store_multipliers")
      .insert(
        storeMultipliers.map((item) => ({
          campaign_id: campaignId,
          ...item
        }))
      );

    if (multiplierError) {
      redirectWithMessage(`Magaza carpanlari eklenemedi: ${multiplierError.message}`, "error", redirectTo);
    }
  }

  if (allowedEntryProfileIds.length > 0) {
    const { error: permissionError } = await supabase.from("campaign_entry_permissions").insert(
      allowedEntryProfileIds.map((profileId) => ({
        campaign_id: campaignId,
        profile_id: profileId
      }))
    );

    if (permissionError) {
      redirectWithMessage(
        `Kampanya olustu ama giris yetkileri kaydedilemedi: ${permissionError.message}`,
        "error",
        redirectTo
      );
    }
  }

  const { error: productError } = await supabase.from("campaign_products").insert(
    products.map((product) => ({
      ...product,
      campaign_id: campaignId
    }))
  );

  if (productError) {
    redirectWithMessage(`Kampanya urunleri eklenemedi: ${productError.message}`, "error", redirectTo);
  }

  await broadcastNotification({
    title: `Yeni kampanya acildi: ${name}`,
    body: `${startAtInput} - ${endAtInput} arasinda yeni kampanya yayinda. Hedefi kacirmayin.`,
    linkPath: "/kampanyalar",
    level: "success"
  });

  refreshCampaignPages();
  redirectWithMessage("Kampanya ve urunleri basariyla olusturuldu.", "success", redirectTo);
}

export async function duplicateCampaignAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const sourceCampaignId = String(formData.get("campaignId") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const startAtInput = String(formData.get("startAt") ?? "").trim();
  const endAtInput = String(formData.get("endAt") ?? "").trim();
  const startAt = localDateTimeToIso(startAtInput);
  const endAt = localDateTimeToIso(endAtInput);

  if (!sourceCampaignId || !name || !startAt || !endAt) {
    redirectWithMessage("Kampanya kopyasi icin ad, baslangic ve bitis zamani zorunlu.", "error", redirectTo);
  }

  if (new Date(startAt).getTime() >= new Date(endAt).getTime()) {
    redirectWithMessage("Kopyanin bitis zamani baslangic zamanindan sonra olmali.", "error", redirectTo);
  }

  const [campaignResult, productsResult, storeMultipliersResult, profileMultipliersResult, permissionsResult] =
    await Promise.all([
      supabase
        .from("campaigns")
        .select(
          "description, mode, scoring, reward_title, reward_details, reward_threshold_value, reward_first, reward_second, reward_third"
        )
        .eq("id", sourceCampaignId)
        .single(),
      supabase
        .from("campaign_products")
        .select("name, sku, unit_label, base_points, sort_order")
        .eq("campaign_id", sourceCampaignId)
        .order("sort_order"),
      supabase
        .from("campaign_store_multipliers")
        .select("store_id, multiplier")
        .eq("campaign_id", sourceCampaignId),
      supabase
        .from("campaign_profile_multipliers")
        .select("profile_id, multiplier")
        .eq("campaign_id", sourceCampaignId),
      supabase
        .from("campaign_entry_permissions")
        .select("profile_id")
        .eq("campaign_id", sourceCampaignId)
    ]);

  const campaignReadError = [
    campaignResult.error,
    productsResult.error,
    storeMultipliersResult.error,
    profileMultipliersResult.error,
    permissionsResult.error
  ].find(Boolean);

  if (campaignReadError) {
    redirectWithMessage(`Kampanya kurgusu okunamadi: ${campaignReadError.message}`, "error", redirectTo);
    return;
  }

  if (campaignResult.error || !campaignResult.data) {
    redirectWithMessage("Kopyalanacak kampanya bulunamadi.", "error", redirectTo);
    return;
  }

  const source = campaignResult.data;
  const { data: copiedCampaign, error: copyError } = await supabase
    .from("campaigns")
    .insert({
      name,
      description: source.description,
      mode: source.mode,
      scoring: source.scoring,
      start_date: startAtInput.slice(0, 10),
      end_date: endAtInput.slice(0, 10),
      start_at: startAt,
      end_at: endAt,
      reward_title: source.reward_title,
      reward_details: source.reward_details,
      reward_threshold_value: source.reward_threshold_value,
      reward_first: source.reward_first,
      reward_second: source.reward_second,
      reward_third: source.reward_third,
      is_active: true
    })
    .select("id")
    .single();

  if (copyError || !copiedCampaign?.id) {
    redirectWithMessage(`Kampanya kopyalanamadi: ${copyError?.message ?? "Bilinmeyen hata"}`, "error", redirectTo);
    return;
  }

  const copiedCampaignId = copiedCampaign.id;
  const copyResults = await Promise.all([
    productsResult.data?.length
      ? supabase.from("campaign_products").insert(
          productsResult.data.map((product) => ({ ...product, campaign_id: copiedCampaignId }))
        )
      : Promise.resolve({ error: null }),
    storeMultipliersResult.data?.length
      ? supabase.from("campaign_store_multipliers").insert(
          storeMultipliersResult.data.map((item) => ({ ...item, campaign_id: copiedCampaignId }))
        )
      : Promise.resolve({ error: null }),
    profileMultipliersResult.data?.length
      ? supabase.from("campaign_profile_multipliers").insert(
          profileMultipliersResult.data.map((item) => ({ ...item, campaign_id: copiedCampaignId }))
        )
      : Promise.resolve({ error: null }),
    permissionsResult.data?.length
      ? supabase.from("campaign_entry_permissions").insert(
          permissionsResult.data.map((item) => ({ ...item, campaign_id: copiedCampaignId }))
        )
      : Promise.resolve({ error: null })
  ]);
  const failedCopy = copyResults.find((result) => result.error);

  if (failedCopy?.error) {
    await supabase.from("campaigns").delete().eq("id", copiedCampaignId);
    redirectWithMessage(`Kampanya kurgusu kopyalanamadi: ${failedCopy.error.message}`, "error", redirectTo);
    return;
  }

  await broadcastNotification({
    title: `Yeni kampanya acildi: ${name}`,
    body: `${startAtInput} - ${endAtInput} arasinda kopyalanan kampanya yayinda.`,
    linkPath: "/kampanyalar",
    level: "success"
  });

  refreshCampaignPages();
  redirectWithMessage("Kampanya kurgusu yeni tarihlerle kopyalandi.", "success", redirectTo);
}

export async function updateCampaignAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const campaignId = String(formData.get("campaignId") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const mode = String(formData.get("mode") ?? "employee");
  const scoring = String(formData.get("scoring") ?? "points");
  const startAtInput = String(formData.get("startAt") ?? "").trim();
  const endAtInput = String(formData.get("endAt") ?? "").trim();
  const rewardTitle = String(formData.get("rewardTitle") ?? "").trim();
  const rewardDetails = String(formData.get("rewardDetails") ?? "").trim();
  const rewardThresholdValueRaw = String(formData.get("rewardThresholdValue") ?? "").trim();
  const rewardFirst = String(formData.get("rewardFirst") ?? "").trim();
  const rewardSecond = String(formData.get("rewardSecond") ?? "").trim();
  const rewardThird = String(formData.get("rewardThird") ?? "").trim();
  const storeMultipliersText = String(formData.get("storeMultipliers") ?? "").trim();
  const allowedEntryProfileIds = parseAllowedEntryProfileIds(formData);
  const startAt = localDateTimeToIso(startAtInput);
  const endAt = localDateTimeToIso(endAtInput);
  const startDate = startAtInput.slice(0, 10);
  const endDate = endAtInput.slice(0, 10);
  let storeMultipliers: Array<{ store_id: string; multiplier: number }> = [];
  const rewardThresholdValue = rewardThresholdValueRaw ? Number(rewardThresholdValueRaw) : null;

  if (!campaignId || !name || !startAt || !endAt) {
    redirectWithMessage("Kampanya guncelleme icin gerekli alanlar eksik.", "error", redirectTo);
  }

  if (new Date(startAt).getTime() >= new Date(endAt).getTime()) {
    redirectWithMessage("Bitis zamani baslangic zamanindan sonra olmali.", "error", redirectTo);
  }

  if (rewardThresholdValueRaw && (!Number.isFinite(rewardThresholdValue) || Number(rewardThresholdValue) <= 0)) {
    redirectWithMessage("Odul esigi sifirdan buyuk bir adet veya puan olmali.", "error", redirectTo);
  }

  try {
    storeMultipliers = await parseStoreMultipliers(storeMultipliersText);
  } catch (error) {
    redirectWithMessage(error instanceof Error ? error.message : "Magaza carpanlari okunamadi.", "error", redirectTo);
  }

  const { error: campaignError } = await supabase
    .from("campaigns")
    .update({
      name,
      description: description || null,
      mode,
      scoring,
      start_date: startDate,
      end_date: endDate,
      start_at: startAt,
      end_at: endAt,
      reward_title: rewardTitle || null,
      reward_details: rewardDetails || null,
      reward_threshold_value: rewardThresholdValue,
      reward_first: rewardFirst || null,
      reward_second: rewardSecond || null,
      reward_third: rewardThird || null
    })
    .eq("id", campaignId);

  if (campaignError) {
    redirectWithMessage(`Kampanya guncellenemedi: ${campaignError.message}`, "error", redirectTo);
  }

  const { error: clearMultiplierError } = await supabase
    .from("campaign_store_multipliers")
    .delete()
    .eq("campaign_id", campaignId);

  if (clearMultiplierError) {
    redirectWithMessage(`Eski magaza carpanlari silinemedi: ${clearMultiplierError.message}`, "error", redirectTo);
  }

  if (storeMultipliers.length > 0) {
    const { error: insertMultiplierError } = await supabase
      .from("campaign_store_multipliers")
      .insert(
        storeMultipliers.map((item) => ({
          campaign_id: campaignId,
          ...item
        }))
      );

    if (insertMultiplierError) {
      redirectWithMessage(`Yeni magaza carpanlari eklenemedi: ${insertMultiplierError.message}`, "error", redirectTo);
    }
  }

  const { error: clearPermissionError } = await supabase
    .from("campaign_entry_permissions")
    .delete()
    .eq("campaign_id", campaignId);

  if (clearPermissionError) {
    redirectWithMessage(
      `Kampanya guncellendi ama giris yetkileri temizlenemedi: ${clearPermissionError.message}`,
      "error",
      redirectTo
    );
  }

  if (allowedEntryProfileIds.length > 0) {
    const { error: permissionError } = await supabase.from("campaign_entry_permissions").insert(
      allowedEntryProfileIds.map((profileId) => ({
        campaign_id: campaignId,
        profile_id: profileId
      }))
    );

    if (permissionError) {
      redirectWithMessage(
        `Kampanya guncellendi ama giris yetkileri kaydedilemedi: ${permissionError.message}`,
        "error",
        redirectTo
      );
    }
  }

  await broadcastNotification({
    title: `Kampanya guncellendi: ${name}`,
    body: "Saat, odul veya carpan bilgileri yenilendi. Son durumu kontrol edin.",
    linkPath: "/kampanyalar",
    level: "info"
  });

  refreshCampaignPages();
  redirectWithMessage("Kampanya bilgileri guncellendi.", "success", redirectTo);
}

export async function createDuelAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const scoring = String(formData.get("scoring") ?? "points");
  const startAtInput = String(formData.get("startAt") ?? "").trim();
  const endAtInput = String(formData.get("endAt") ?? "").trim();
  const duelProductsText = String(formData.get("duelProducts") ?? "").trim();
  const duelStoreMultipliersText = String(formData.get("duelStoreMultipliers") ?? "").trim();
  const duelParticipantsText = String(formData.get("duelParticipants") ?? "").trim();
  const allowedEntryProfileIds = parseAllowedEntryProfileIds(formData);
  let products: ParsedDuelProduct[] = [];
  const startAt = localDateTimeToIso(startAtInput);
  const endAt = localDateTimeToIso(endAtInput);
  let participants: ParsedDuelParticipant[] = [];
  let storeMultipliers: Array<{ store_id: string; multiplier: number }> = [];

  if (!name || !startAt || !endAt) {
    redirectWithMessage("Duello icin ad, baslangic ve bitis zamani zorunlu.", "error", redirectTo);
  }

  if (new Date(startAt).getTime() >= new Date(endAt).getTime()) {
    redirectWithMessage("Duello bitis zamani baslangic zamanindan sonra olmali.", "error", redirectTo);
  }

  try {
    products = parseDuelProducts(duelProductsText);
  } catch (error) {
    redirectWithMessage(error instanceof Error ? error.message : "Duello urunleri okunamadi.", "error", redirectTo);
  }

  if (products.length === 0) {
    redirectWithMessage("Duello icin en az bir urun tanimlamalisiniz.", "error", redirectTo);
  }

  try {
    participants = await parseDuelParticipants(duelParticipantsText);
  } catch (error) {
    redirectWithMessage(error instanceof Error ? error.message : "Duello katilimcilari okunamadi.", "error", redirectTo);
  }

  try {
    storeMultipliers = await parseStoreMultipliers(duelStoreMultipliersText);
  } catch (error) {
    redirectWithMessage(error instanceof Error ? error.message : "Duello magaza carpanlari okunamadi.", "error", redirectTo);
  }

  const { data: duel, error: duelError } = await supabase
    .from("duels")
    .insert({
      name,
      description: description || null,
      scoring,
      start_at: startAt,
      end_at: endAt,
      is_active: true
    })
    .select("id")
    .single();

  if (duelError || !duel?.id) {
    redirectWithMessage(`Duello olusturulamadi: ${duelError?.message ?? "Bilinmeyen hata"}`, "error", redirectTo);
  }

  const duelId = duel?.id;

  if (!duelId) {
    redirectWithMessage("Duello kaydi olusturuldu ancak kimlik bilgisi alinamadi.", "error", redirectTo);
  }

  const { error: productError } = await supabase.from("duel_products").insert(
    products.map((product) => ({
      duel_id: duelId,
      name: product.name,
      base_points: product.base_points,
      unit_label: product.unit_label,
      sort_order: product.sort_order
    }))
  );

  if (productError) {
    redirectWithMessage(`Duello urunleri kaydedilemedi: ${productError.message}`, "error", redirectTo);
  }

  const { data: insertedParticipants, error: participantError } = await supabase
    .from("duel_participants")
    .insert(
      participants.map((participant) => ({
        duel_id: duelId,
        matchup_no: participant.matchup_no,
        label: participant.label,
        participant_mode: participant.participant_mode,
        profile_id: participant.profile_id,
        sort_order: participant.sort_order,
        winner_description: participant.winner_description,
        loser_description: participant.loser_description
      }))
    )
    .select("id, sort_order");

  if (participantError) {
    redirectWithMessage(`Duello katilimcilari kaydedilemedi: ${participantError.message}`, "error", redirectTo);
  }

  const participantIdByOrder = new Map(
    (((insertedParticipants as Array<{ id: string; sort_order: number }> | null) ?? [])).map((row) => [
      row.sort_order,
      row.id
    ])
  );

  const memberInserts = participants.flatMap((participant) => {
    const duelParticipantId = participantIdByOrder.get(participant.sort_order);

    if (!duelParticipantId) {
      return [];
    }

    if (participant.participant_mode === "profile") {
      return [];
    }

    return participant.member_profile_ids.map((profileId) => ({
      duel_participant_id: duelParticipantId,
      profile_id: profileId
    }));
  });

  if (memberInserts.length > 0) {
    const { error: memberError } = await supabase
      .from("duel_participant_members")
      .insert(memberInserts);

    if (memberError) {
      redirectWithMessage(`Duello grup uyeleri kaydedilemedi: ${memberError.message}`, "error", redirectTo);
    }
  }

  if (storeMultipliers.length > 0) {
    const { error: multiplierError } = await supabase
      .from("duel_store_multipliers")
      .insert(
        storeMultipliers.map((item) => ({
          duel_id: duelId,
          ...item
        }))
      );

    if (multiplierError) {
      redirectWithMessage(`Duello magaza carpanlari kaydedilemedi: ${multiplierError.message}`, "error", redirectTo);
    }
  }

  if (allowedEntryProfileIds.length > 0) {
    const { error: permissionError } = await supabase.from("duel_entry_permissions").insert(
      allowedEntryProfileIds.map((profileId) => ({
        duel_id: duelId,
        profile_id: profileId
      }))
    );

    if (permissionError) {
      redirectWithMessage(`Duello giris yetkileri kaydedilemedi: ${permissionError.message}`, "error", redirectTo);
    }
  }

  await broadcastNotification({
    title: `Yeni duello basladi: ${name}`,
    body: `${startAtInput} - ${endAtInput} arasinda yeni duello acildi. Gunluk Kampanyalar menusunden takip edin.`,
    linkPath: "/kampanyalar"
  });

  refreshCampaignPages();
  revalidatePath(`/kampanyalar/duello/${duelId}`);
  redirectWithMessage("Duello basariyla olusturuldu.", "success", redirectTo);
}

export async function duplicateDuelAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const sourceDuelId = String(formData.get("duelId") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const startAtInput = String(formData.get("startAt") ?? "").trim();
  const endAtInput = String(formData.get("endAt") ?? "").trim();
  const startAt = localDateTimeToIso(startAtInput);
  const endAt = localDateTimeToIso(endAtInput);

  if (!sourceDuelId || !name || !startAt || !endAt) {
    redirectWithMessage("Duello kopyasi icin ad, baslangic ve bitis zamani zorunlu.", "error", redirectTo);
  }

  if (new Date(startAt).getTime() >= new Date(endAt).getTime()) {
    redirectWithMessage("Kopyanin bitis zamani baslangic zamanindan sonra olmali.", "error", redirectTo);
  }

  const [duelResult, productsResult, participantsResult, multipliersResult, permissionsResult] = await Promise.all([
    supabase.from("duels").select("description, scoring").eq("id", sourceDuelId).single(),
    supabase
      .from("duel_products")
      .select("name, unit_label, base_points, sort_order")
      .eq("duel_id", sourceDuelId)
      .order("sort_order"),
    supabase
      .from("duel_participants")
      .select(
        "id, matchup_no, label, participant_mode, profile_id, sort_order, winner_description, loser_description"
      )
      .eq("duel_id", sourceDuelId)
      .order("sort_order"),
    supabase.from("duel_store_multipliers").select("store_id, multiplier").eq("duel_id", sourceDuelId),
    supabase.from("duel_entry_permissions").select("profile_id").eq("duel_id", sourceDuelId)
  ]);

  const duelReadError = [
    duelResult.error,
    productsResult.error,
    participantsResult.error,
    multipliersResult.error,
    permissionsResult.error
  ].find(Boolean);

  if (duelReadError) {
    redirectWithMessage(`Duello kurgusu okunamadi: ${duelReadError.message}`, "error", redirectTo);
    return;
  }

  if (duelResult.error || !duelResult.data) {
    redirectWithMessage("Kopyalanacak duello bulunamadi.", "error", redirectTo);
    return;
  }

  const sourceParticipants = participantsResult.data ?? [];
  const { data: memberRows, error: memberReadError } = sourceParticipants.length
    ? await supabase
        .from("duel_participant_members")
        .select("duel_participant_id, profile_id")
        .in("duel_participant_id", sourceParticipants.map((participant) => participant.id))
    : { data: [] as Array<{ duel_participant_id: string; profile_id: string }>, error: null };

  if (memberReadError) {
    redirectWithMessage(`Duello grup uyeleri okunamadi: ${memberReadError.message}`, "error", redirectTo);
    return;
  }

  const { data: copiedDuel, error: copyError } = await supabase
    .from("duels")
    .insert({
      name,
      description: duelResult.data.description,
      scoring: duelResult.data.scoring,
      start_at: startAt,
      end_at: endAt,
      is_active: true
    })
    .select("id")
    .single();

  if (copyError || !copiedDuel?.id) {
    redirectWithMessage(`Duello kopyalanamadi: ${copyError?.message ?? "Bilinmeyen hata"}`, "error", redirectTo);
    return;
  }

  const copiedDuelId = copiedDuel.id;
  const baseCopyResults = await Promise.all([
    productsResult.data?.length
      ? supabase.from("duel_products").insert(
          productsResult.data.map((product) => ({ ...product, duel_id: copiedDuelId }))
        )
      : Promise.resolve({ error: null }),
    multipliersResult.data?.length
      ? supabase.from("duel_store_multipliers").insert(
          multipliersResult.data.map((item) => ({ ...item, duel_id: copiedDuelId }))
        )
      : Promise.resolve({ error: null }),
    permissionsResult.data?.length
      ? supabase.from("duel_entry_permissions").insert(
          permissionsResult.data.map((item) => ({ ...item, duel_id: copiedDuelId }))
        )
      : Promise.resolve({ error: null })
  ]);
  const failedBaseCopy = baseCopyResults.find((result) => result.error);

  if (failedBaseCopy?.error) {
    await supabase.from("duels").delete().eq("id", copiedDuelId);
    redirectWithMessage(`Duello kurgusu kopyalanamadi: ${failedBaseCopy.error.message}`, "error", redirectTo);
    return;
  }

  const { data: copiedParticipants, error: participantCopyError } = sourceParticipants.length
    ? await supabase
        .from("duel_participants")
        .insert(
          sourceParticipants.map(({ id: _id, ...participant }) => ({ ...participant, duel_id: copiedDuelId }))
        )
        .select("id, sort_order")
    : { data: [] as Array<{ id: string; sort_order: number }>, error: null };

  if (participantCopyError) {
    await supabase.from("duels").delete().eq("id", copiedDuelId);
    redirectWithMessage(`Duello katilimcilari kopyalanamadi: ${participantCopyError.message}`, "error", redirectTo);
    return;
  }

  const copiedParticipantBySortOrder = new Map(
    (copiedParticipants ?? []).map((participant) => [participant.sort_order, participant.id])
  );
  const sourceParticipantById = new Map(sourceParticipants.map((participant) => [participant.id, participant]));
  const copiedMembers = (memberRows ?? []).flatMap((member) => {
    const sourceParticipant = sourceParticipantById.get(member.duel_participant_id);
    const copiedParticipantId = sourceParticipant
      ? copiedParticipantBySortOrder.get(sourceParticipant.sort_order)
      : null;
    return copiedParticipantId
      ? [{ duel_participant_id: copiedParticipantId, profile_id: member.profile_id }]
      : [];
  });

  if (copiedMembers.length) {
    const { error: memberCopyError } = await supabase.from("duel_participant_members").insert(copiedMembers);
    if (memberCopyError) {
      await supabase.from("duels").delete().eq("id", copiedDuelId);
      redirectWithMessage(`Duello grup uyeleri kopyalanamadi: ${memberCopyError.message}`, "error", redirectTo);
      return;
    }
  }

  await broadcastNotification({
    title: `Yeni duello basladi: ${name}`,
    body: `${startAtInput} - ${endAtInput} arasinda kopyalanan duello acildi.`,
    linkPath: "/kampanyalar"
  });

  refreshCampaignPages();
  revalidatePath(`/kampanyalar/duello/${copiedDuelId}`);
  redirectWithMessage("Duello kurgusu yeni tarihlerle kopyalandi.", "success", redirectTo);
}

export async function updateDuelAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const duelId = String(formData.get("duelId") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const scoring = String(formData.get("scoring") ?? "points");
  const startAtInput = String(formData.get("startAt") ?? "").trim();
  const endAtInput = String(formData.get("endAt") ?? "").trim();
  const startAt = localDateTimeToIso(startAtInput);
  const endAt = localDateTimeToIso(endAtInput);
  const allowedEntryProfileIds = parseAllowedEntryProfileIds(formData);
  let products: ParsedDuelProduct[] = [];
  let participants: ParsedDuelParticipant[] = [];
  let storeMultipliers: Array<{ store_id: string; multiplier: number }> = [];

  if (!duelId || !name || !startAt || !endAt) {
    redirectWithMessage("Duello icin ad, baslangic ve bitis zamani zorunlu.", "error", redirectTo);
  }

  if (new Date(startAt).getTime() >= new Date(endAt).getTime()) {
    redirectWithMessage("Duello bitis zamani baslangic zamanindan sonra olmali.", "error", redirectTo);
  }

  try {
    products = parseDuelProducts(String(formData.get("duelProducts") ?? ""));
    participants = await parseDuelParticipants(String(formData.get("duelParticipants") ?? ""));
    storeMultipliers = await parseStoreMultipliers(
      String(formData.get("duelStoreMultipliers") ?? "")
    );
  } catch (error) {
    redirectWithMessage(error instanceof Error ? error.message : "Duello bilgileri okunamadi.", "error", redirectTo);
  }

  if (products.length === 0) {
    redirectWithMessage("Duello icin en az bir urun tanimlamalisiniz.", "error", redirectTo);
  }

  const [{ data: existingProducts }, { data: existingParticipants }] = await Promise.all([
    supabase.from("duel_products").select("id").eq("duel_id", duelId),
    supabase.from("duel_participants").select("id").eq("duel_id", duelId)
  ]);
  const existingProductIds = new Set((existingProducts ?? []).map((row) => row.id));
  const existingParticipantIds = new Set((existingParticipants ?? []).map((row) => row.id));

  if (
    products.some((product) => product.id && !existingProductIds.has(product.id)) ||
    participants.some((participant) => participant.id && !existingParticipantIds.has(participant.id))
  ) {
    redirectWithMessage("Duello kayitlari eslesmedi. Sayfayi yenileyip tekrar deneyin.", "error", redirectTo);
  }

  const { error: duelError } = await supabase
    .from("duels")
    .update({ name, description: description || null, scoring, start_at: startAt, end_at: endAt })
    .eq("id", duelId);

  if (duelError) {
    redirectWithMessage(`Duello guncellenemedi: ${duelError.message}`, "error", redirectTo);
  }

  for (const product of products.filter((row) => row.id)) {
    const { error } = await supabase
      .from("duel_products")
      .update({
        name: product.name,
        base_points: product.base_points,
        unit_label: product.unit_label,
        sort_order: product.sort_order
      })
      .eq("id", product.id!)
      .eq("duel_id", duelId);
    if (error) {
      redirectWithMessage(`Duello urunu guncellenemedi: ${error.message}`, "error", redirectTo);
    }
  }

  const newProducts = products.filter((row) => !row.id);
  if (newProducts.length) {
    const { error } = await supabase.from("duel_products").insert(
      newProducts.map((product) => ({
        duel_id: duelId,
        name: product.name,
        base_points: product.base_points,
        unit_label: product.unit_label,
        sort_order: product.sort_order
      }))
    );
    if (error) {
      redirectWithMessage(`Yeni duello urunleri eklenemedi: ${error.message}`, "error", redirectTo);
    }
  }

  const keptProductIds = products.flatMap((row) => (row.id ? [row.id] : []));
  const removedProductIds = [...existingProductIds].filter((id) => !keptProductIds.includes(id));
  if (removedProductIds.length) {
    await supabase.from("duel_products").delete().in("id", removedProductIds).eq("duel_id", duelId);
  }

  for (const participant of participants.filter((row) => row.id)) {
    const { error } = await supabase
      .from("duel_participants")
      .update({
        matchup_no: participant.matchup_no,
        label: participant.label,
        participant_mode: participant.participant_mode,
        profile_id: participant.profile_id,
        sort_order: participant.sort_order,
        winner_description: participant.winner_description,
        loser_description: participant.loser_description
      })
      .eq("id", participant.id!)
      .eq("duel_id", duelId);
    if (error) {
      redirectWithMessage(`Duello tarafi guncellenemedi: ${error.message}`, "error", redirectTo);
    }
  }

  const newParticipants = participants.filter((row) => !row.id);
  let insertedParticipants: Array<{ id: string; sort_order: number }> = [];
  if (newParticipants.length) {
    const { data, error } = await supabase
      .from("duel_participants")
      .insert(
        newParticipants.map((participant) => ({
          duel_id: duelId,
          matchup_no: participant.matchup_no,
          label: participant.label,
          participant_mode: participant.participant_mode,
          profile_id: participant.profile_id,
          sort_order: participant.sort_order,
          winner_description: participant.winner_description,
          loser_description: participant.loser_description
        }))
      )
      .select("id, sort_order");
    if (error) {
      redirectWithMessage(`Yeni duello taraflari eklenemedi: ${error.message}`, "error", redirectTo);
    }
    insertedParticipants = data ?? [];
  }

  const participantIdByOrder = new Map<number, string>();
  participants.forEach((participant) => {
    if (participant.id) participantIdByOrder.set(participant.sort_order, participant.id);
  });
  insertedParticipants.forEach((participant) =>
    participantIdByOrder.set(participant.sort_order, participant.id)
  );

  const keptParticipantIds = [...participantIdByOrder.values()];
  const removedParticipantIds = [...existingParticipantIds].filter(
    (id) => !keptParticipantIds.includes(id)
  );
  if (removedParticipantIds.length) {
    await supabase.from("duel_participants").delete().in("id", removedParticipantIds).eq("duel_id", duelId);
  }

  if (keptParticipantIds.length) {
    const { error } = await supabase
      .from("duel_participant_members")
      .delete()
      .in("duel_participant_id", keptParticipantIds);
    if (error) {
      redirectWithMessage(`Eski grup uyeleri temizlenemedi: ${error.message}`, "error", redirectTo);
    }
  }

  const memberInserts = participants.flatMap((participant) => {
    const participantId = participantIdByOrder.get(participant.sort_order);
    return participantId && participant.participant_mode === "group"
      ? participant.member_profile_ids.map((profileId) => ({
          duel_participant_id: participantId,
          profile_id: profileId
        }))
      : [];
  });
  if (memberInserts.length) {
    const { error } = await supabase.from("duel_participant_members").insert(memberInserts);
    if (error) {
      redirectWithMessage(`Duello grup uyeleri kaydedilemedi: ${error.message}`, "error", redirectTo);
    }
  }

  await Promise.all([
    supabase.from("duel_store_multipliers").delete().eq("duel_id", duelId),
    supabase.from("duel_entry_permissions").delete().eq("duel_id", duelId)
  ]);

  if (storeMultipliers.length) {
    const { error } = await supabase.from("duel_store_multipliers").insert(
      storeMultipliers.map((item) => ({ duel_id: duelId, ...item }))
    );
    if (error) {
      redirectWithMessage(`Duello magaza carpanlari kaydedilemedi: ${error.message}`, "error", redirectTo);
    }
  }

  if (allowedEntryProfileIds.length) {
    const { error } = await supabase.from("duel_entry_permissions").insert(
      allowedEntryProfileIds.map((profileId) => ({ duel_id: duelId, profile_id: profileId }))
    );
    if (error) {
      redirectWithMessage(`Duello giris yetkileri kaydedilemedi: ${error.message}`, "error", redirectTo);
    }
  }

  refreshCampaignPages();
  revalidatePath(`/kampanyalar/duello/${duelId}`);
  redirectWithMessage("Duello kurgusu guncellendi.", "success", redirectTo);
}

export async function endDuelAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const duelId = String(formData.get("duelId") ?? "").trim();

  if (!duelId) {
    redirectWithMessage("Bitirilecek duello secilmedi.", "error", redirectTo);
  }

  const { error } = await supabase
    .from("duels")
    .update({ is_active: false, end_at: new Date().toISOString() })
    .eq("id", duelId);

  if (error) {
    redirectWithMessage(`Duello bitirilemedi: ${error.message}`, "error", redirectTo);
  }

  refreshCampaignPages();
  revalidatePath(`/kampanyalar/duello/${duelId}`);
  redirectWithMessage("Duello sonlandirildi.", "success", redirectTo);
}

export async function deleteDuelAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const duelId = String(formData.get("duelId") ?? "").trim();

  if (!duelId) {
    redirectWithMessage("Silinecek duello secilmedi.", "error", redirectTo);
  }

  const { error } = await supabase.from("duels").delete().eq("id", duelId);

  if (error) {
    redirectWithMessage(`Duello silinemedi: ${error.message}`, "error", redirectTo);
  }

  refreshCampaignPages();
  redirectWithMessage("Duello silindi.", "success", redirectTo);
}

export async function endCampaignAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const campaignId = String(formData.get("campaignId") ?? "");
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const endedAt = now.toISOString();

  const { error } = await supabase
    .from("campaigns")
    .update({
      is_active: false,
      end_date: today,
      end_at: endedAt
    })
    .eq("id", campaignId);

  if (error) {
    redirectWithMessage(`Kampanya sonlandirilamadi: ${error.message}`, "error", redirectTo);
  }

  await broadcastNotification({
    title: "Kampanya sonuclandi",
    body: "Bir kampanya sonlandirildi. Sonuclanan kampanyalar alanindan kazananlari kontrol edin.",
    linkPath: "/kampanyalar",
    level: "warning"
  });

  refreshCampaignPages();
  redirectWithMessage("Kampanya sonlandirildi.", "success", redirectTo);
}

export async function deleteCampaignAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const campaignId = String(formData.get("campaignId") ?? "");

  const { error } = await supabase.from("campaigns").delete().eq("id", campaignId);

  if (error) {
    redirectWithMessage(`Kampanya silinemedi: ${error.message}`, "error", redirectTo);
  }

  refreshCampaignPages();
  redirectWithMessage("Kampanya silindi.", "success", redirectTo);
}

export async function createCampaignSaleByAdminAction(formData: FormData) {
  const { profile } = await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const campaignId = String(formData.get("campaignId") ?? "").trim();
  const productId = String(formData.get("productId") ?? "").trim();
  const quantity = Number(String(formData.get("quantity") ?? "").trim());
  const targetProfileId = String(formData.get("targetProfileId") ?? "").trim();
  const targetStoreId = String(formData.get("targetStoreId") ?? "").trim();

  if (!campaignId || !productId || !Number.isFinite(quantity) || quantity === 0) {
    redirectWithMessage("Kampanya satisi icin urun ve sifirdan farkli miktar zorunlu.", "error", redirectTo);
  }

  const [{ data: campaign }, { data: product }] = await Promise.all([
    supabase.from("campaigns").select("id, mode, scoring").eq("id", campaignId).single(),
    supabase
      .from("campaign_products")
      .select("id, campaign_id, name, base_points, unit_label")
      .eq("id", productId)
      .single()
  ]);

  if (!campaign || !product || product.campaign_id !== campaignId) {
    redirectWithMessage("Kampanya veya kampanya urunu bulunamadi.", "error", redirectTo);
  }

  let finalTargetProfileId: string | null = null;
  let finalTargetStoreId: string | null = null;
  let multiplierStoreId: string | null = null;
  let profileMultiplierTargetId: string | null = null;

  if (campaign!.mode === "employee") {
    if (!targetProfileId) {
      redirectWithMessage("Calisan bazli kampanyada hedef personel secmelisiniz.", "error", redirectTo);
    }

    const { data: targetProfile } = await supabase
      .from("profiles")
      .select("id, store_id, approval, role, is_on_leave")
      .eq("id", targetProfileId)
      .single();

    if (
      !targetProfile ||
      targetProfile.approval !== "approved" ||
      targetProfile.role !== "employee" ||
      targetProfile.is_on_leave
    ) {
      redirectWithMessage("Secilen personel aktif ve onayli bir calisan olmali.", "error", redirectTo);
    }

    finalTargetProfileId = targetProfile!.id;
    multiplierStoreId = targetProfile!.store_id;
    profileMultiplierTargetId = targetProfile!.id;
  } else {
    if (!targetStoreId) {
      redirectWithMessage("Magaza bazli kampanyada hedef magaza secmelisiniz.", "error", redirectTo);
    }

    const { data: targetStore } = await supabase
      .from("stores")
      .select("id, is_active")
      .eq("id", targetStoreId)
      .single();

    if (!targetStore || !targetStore.is_active) {
      redirectWithMessage("Secilen magaza aktif olmali.", "error", redirectTo);
    }

    finalTargetStoreId = targetStore!.id;
    multiplierStoreId = targetStore!.id;
  }

  const [{ data: storeMultiplierRow }, { data: profileMultiplierRow }] = await Promise.all([
    multiplierStoreId
      ? supabase
          .from("campaign_store_multipliers")
          .select("multiplier")
          .eq("campaign_id", campaignId)
          .eq("store_id", multiplierStoreId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    profileMultiplierTargetId
      ? supabase
          .from("campaign_profile_multipliers")
          .select("multiplier")
          .eq("campaign_id", campaignId)
          .eq("profile_id", profileMultiplierTargetId)
          .maybeSingle()
      : Promise.resolve({ data: null })
  ]);

  const rawScore =
    campaign!.scoring === "points" ? quantity * Number(product!.base_points ?? 1) : quantity;
  const weightedScore =
    rawScore * Number(storeMultiplierRow?.multiplier ?? 1) * Number(profileMultiplierRow?.multiplier ?? 1);

  const { error } = await supabase.from("sales_entries").insert({
    campaign_id: campaignId,
    product_id: productId,
    actor_profile_id: profile.id,
    target_profile_id: finalTargetProfileId,
    target_store_id: finalTargetStoreId,
    quantity,
    raw_score: rawScore,
    weighted_score: weightedScore
  });

  if (error) {
    redirectWithMessage(`Kampanya satisi eklenemedi: ${error.message}`, "error", redirectTo);
  }

  refreshCampaignPages();
  redirectWithMessage("Kampanya satis kaydi eklendi.", "success", redirectTo);
}

export async function updateCampaignSaleAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const saleId = String(formData.get("saleId") ?? "").trim();
  const campaignId = String(formData.get("campaignId") ?? "").trim();
  const quantity = Number(String(formData.get("quantity") ?? "").trim());

  if (!saleId || !campaignId || !Number.isFinite(quantity)) {
    redirectWithMessage("Kampanya satisi guncellemek icin miktar zorunlu.", "error", redirectTo);
  }

  const { data: entry } = await supabase
    .from("sales_entries")
    .select("id, campaign_id, product_id, actor_profile_id, target_profile_id, target_store_id")
    .eq("id", saleId)
    .eq("campaign_id", campaignId)
    .single();

  if (!entry) {
    redirectWithMessage("Kampanya satis kaydi bulunamadi.", "error", redirectTo);
  }

  if (quantity === 0) {
    const { error: deleteError } = await supabase.from("sales_entries").delete().eq("id", saleId);

    if (deleteError) {
      redirectWithMessage(`Kampanya satisi silinemedi: ${deleteError.message}`, "error", redirectTo);
    }

    refreshCampaignPages();
    redirectWithMessage("Kampanya satis kaydi silindi.", "success", redirectTo);
  }

  let recalculated;

  try {
    recalculated = await calculateCampaignSaleForEntry({
      campaignId,
      productId: entry!.product_id,
      actorProfileId: entry!.actor_profile_id,
      targetProfileId: entry!.target_profile_id,
      targetStoreId: entry!.target_store_id,
      quantity
    });
  } catch (error) {
    redirectWithMessage(
      error instanceof Error ? error.message : "Kampanya satis puani hesaplanamadi.",
      "error",
      redirectTo
    );
  }

  const { error } = await supabase
    .from("sales_entries")
    .update({
      quantity,
      raw_score: recalculated!.rawScore,
      weighted_score: recalculated!.weightedScore
    })
    .eq("id", saleId);

  if (error) {
    redirectWithMessage(`Kampanya satisi guncellenemedi: ${error.message}`, "error", redirectTo);
  }

  refreshCampaignPages();
  redirectWithMessage("Kampanya satis kaydi guncellendi.", "success", redirectTo);
}

export async function deleteCampaignSaleAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const saleId = String(formData.get("saleId") ?? "").trim();

  if (!saleId) {
    redirectWithMessage("Silinecek kampanya satisi secilmedi.", "error", redirectTo);
  }

  const { error } = await supabase.from("sales_entries").delete().eq("id", saleId);

  if (error) {
    redirectWithMessage(`Kampanya satisi silinemedi: ${error.message}`, "error", redirectTo);
  }

  refreshCampaignPages();
  redirectWithMessage("Kampanya satis kaydi silindi.", "success", redirectTo);
}

function parseTariffPayload(formData: FormData) {
  return {
    provider: String(formData.get("provider") ?? "Turkcell").trim() || "Turkcell",
    source_url: String(formData.get("source_url") ?? "").trim() || null,
    name: String(formData.get("name") ?? "").trim(),
    category_name: String(formData.get("category_name") ?? "Genel").trim() || "Genel",
    line_type: String(formData.get("line_type") ?? "faturali").trim() || "faturali",
    data_gb: Number(String(formData.get("data_gb") ?? "0").trim() || "0"),
    minutes: Number(String(formData.get("minutes") ?? "0").trim() || "0"),
    sms: Number(String(formData.get("sms") ?? "0").trim() || "0"),
    price: Number(String(formData.get("price") ?? "0").trim() || "0"),
    details: String(formData.get("details") ?? "").trim() || null,
    is_online_only: String(formData.get("is_online_only") ?? "") === "on",
    is_digital_only: String(formData.get("is_digital_only") ?? "") === "on",
    is_active: String(formData.get("is_active") ?? "on") === "on",
    scraped_at: String(formData.get("scraped_at") ?? "").trim() || null
  };
}

export async function createTariffAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const payload = parseTariffPayload(formData);

  if (!payload.name) {
    redirectWithMessage("Tarife adi zorunlu.", "error", redirectTo);
  }

  const { error } = await supabase.from("tariffs").insert(payload);

  if (error) {
    redirectWithMessage(`Tarife eklenemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/tarifeler");
  revalidatePath("/admin/tarifeler");
  redirectWithMessage("Tarife eklendi.", "success", redirectTo);
}

export async function updateTariffAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const tariffId = String(formData.get("tariffId") ?? "").trim();
  const payload = parseTariffPayload(formData);

  if (!tariffId || !payload.name) {
    redirectWithMessage("Tarife guncellemek icin kayit ve ad zorunlu.", "error", redirectTo);
  }

  const { error } = await supabase
    .from("tariffs")
    .update({
      ...payload,
      updated_at: new Date().toISOString()
    })
    .eq("id", tariffId);

  if (error) {
    redirectWithMessage(`Tarife guncellenemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/tarifeler");
  revalidatePath("/admin/tarifeler");
  redirectWithMessage("Tarife guncellendi.", "success", redirectTo);
}

export async function deleteTariffAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  const supabase = createAdminClient();
  const tariffId = String(formData.get("tariffId") ?? "").trim();

  if (!tariffId) {
    redirectWithMessage("Silinecek tarife secilmedi.", "error", redirectTo);
  }

  const { error } = await supabase.from("tariffs").delete().eq("id", tariffId);

  if (error) {
    redirectWithMessage(`Tarife silinemedi: ${error.message}`, "error", redirectTo);
  }

  revalidatePath("/tarifeler");
  revalidatePath("/admin/tarifeler");
  redirectWithMessage("Tarife silindi.", "success", redirectTo);
}

export async function refreshTurkcellTariffsAction(formData: FormData) {
  await requireAdminAccess();
  const redirectTo = getRedirectTo(formData);
  let result:
    | {
        scrapedCount: number;
        updatedCount: number;
        insertedCount: number;
        deactivatedCount: number;
      }
    | null = null;

  try {
    result = await syncTurkcellTariffs();
  } catch (error) {
    redirectWithMessage(
      error instanceof Error ? `Tarifeler yenilenemedi: ${error.message}` : "Tarifeler yenilenemedi.",
      "error",
      redirectTo
    );
  }

  revalidatePath("/tarifeler");
  revalidatePath("/admin/tarifeler");

  if (!result) {
    redirectWithMessage("Tarifeler yenilenemedi.", "error", redirectTo);
  }

  const safeResult = result!;

  redirectWithMessage(
    `Turkcell'den ${safeResult.scrapedCount} tarife cekildi. ${safeResult.insertedCount} yeni, ${safeResult.updatedCount} guncel, ${safeResult.deactivatedCount} pasif.`,
    "success",
    redirectTo
  );
}
