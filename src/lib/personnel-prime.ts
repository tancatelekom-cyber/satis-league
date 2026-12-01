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
  const focus = find("TECNO XIAOMI");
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
