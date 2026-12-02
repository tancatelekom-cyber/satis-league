export type PrimeTier = { threshold: number; value: number };
export type PersonnelPrimeScales = {
  accessory: PrimeTier[];
  sol: PrimeTier[];
  recontract: PrimeTier[];
  focus: PrimeTier[];
};
type Metric = { title: string; actual: number; projectedActual: number | null };
type Category = Metric & { children: Metric[] };
const key = (value: string) => value.toLocaleUpperCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Z0-9]/g, "");
export function parsePersonnelPrimeScales(rows: string[][]): PersonnelPrimeScales {
  const number = (text: string) => Number(text.trim().replace(/[%₺\s]/g, "").replace(/\./g, "").replace(",", "."));
  const read = (column: number) => rows.flatMap(row => {
    const a = row[column]?.trim(), b = row[column + 1]?.trim();
    if (!a || !b) return [];
    const threshold = number(a), value = number(b);
    return Number.isFinite(threshold) && Number.isFinite(value) && threshold >= 0 && value >= 0 ? [{ threshold, value }] : [];
  }).sort((a, b) => a.threshold - b.threshold);
  return { accessory: read(12), sol: read(16), recontract: read(20), focus: read(24) };
}
export function tierValue(tiers: PrimeTier[], actual: number) {
  return [...tiers].sort((a,b) => a.threshold-b.threshold).filter(tier => actual >= tier.threshold).at(-1)?.value ?? 0;
}
export function calculatePersonnelExtraPrime(categories: Category[], scales?: PersonnelPrimeScales) {
  const find = (title: string) => categories.find(category => key(category.title) === key(title));
  const accessory = find("AKSESUAR KARLILIK");
  // Prefer the standalone SOL total; do not also count its activation summary.
  const sol = find("SOL") ?? find("AKTIVASYON")?.children.find(child => key(child.title) === "TOPLAMSOL");
  const recontract = find("REKONTRATLAMA");
  // Prefer the current category name; legacy periods retain their original label.
  // Do not add both totals when a source contains both names.
  const focus = find("ODAK CIHAZLAR TECNO XIAOMI") ?? find("TECNO XIAOMI");
  const pair = (metric: Metric | undefined, tiers: PrimeTier[] = [], mode: "percent" | "unit" | "fixed") => {
    const currentBase = Math.max(0, metric?.actual ?? 0);
    const projectedBase = Math.max(0, metric?.projectedActual ?? currentBase);
    const currentRate = tierValue(tiers, currentBase), projectedRate = tierValue(tiers, projectedBase);
    const reward = (base: number, rate: number) => Math.round((mode === "fixed" ? rate : mode === "percent" ? base * rate / 100 : base * rate) * 100) / 100;
    return { currentBase, projectedBase, currentRate, projectedRate, currentReward: reward(currentBase,currentRate), projectedReward: reward(projectedBase,projectedRate) };
  };
  return {
    accessory: pair(accessory, scales?.accessory, "percent"),
    sol: pair(sol, scales?.sol, "unit"),
    recontract: pair(recontract, scales?.recontract, "fixed"),
    focus: pair(focus, scales?.focus, "unit")
  };
}

export function personnelDailyNeed(summary: Metric & { target: number | null; projectedPercent: number | null; achievementActual?: number }, remainingDays: number, scales?: PersonnelPrimeScales) {
  const percent = summary.projectedPercent ?? 0;
  let referenceLabel = "%100 Hedef";
  let target = summary.target ?? 0;
  if (percent > 100) {
    const categoryKey = key(summary.title);
    const tiers = categoryKey === "AKSESUARKARLILIK" ? scales?.accessory
      : categoryKey === "SOL" || categoryKey === "TOPLAMSOL" ? scales?.sol
      : categoryKey === "REKONTRATLAMA" ? scales?.recontract
      : categoryKey === "TECNOXIAOMI" || categoryKey === "ODAKCIHAZLARTECNOXIAOMI" ? scales?.focus : undefined;
    if (tiers?.length) {
      const next = [...tiers].sort((a,b) => a.threshold-b.threshold).find(tier => tier.threshold > (summary.projectedActual ?? summary.actual));
      if (!next) return { referenceLabel: "En üst skaladasın", dailyRequired: 0 };
      target = next.threshold;
      referenceLabel = `${target.toLocaleString("tr-TR")} ${categoryKey === "AKSESUARKARLILIK" ? "TL" : "Adet"} Skalası`;
    } else {
      const nextPercent = (Math.floor(percent / 10) + 1) * 10;
      target = target * nextPercent / 100;
      referenceLabel = `%${nextPercent} Hedef`;
    }
  }
  const remaining = Math.max(0, target - (summary.achievementActual ?? summary.actual));
  return { referenceLabel, dailyRequired: remainingDays > 0 ? Math.ceil(remaining / remainingDays) : Math.ceil(remaining) };
}
