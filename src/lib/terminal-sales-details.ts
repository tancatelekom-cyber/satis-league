export type TerminalKind = "SP" | "TABLET" | "IOT";
export type TerminalModel = { model: string; count: number; focus: boolean; star: boolean };
export type TerminalDetails = { models: Record<TerminalKind, TerminalModel[]>; error?: string; stores?: Record<string, TerminalDetails> };
type Scope = { personnelIds: string[] } | { storeCode: string } | { company: true; storeCodes?: string[] };
const normalize = (value: string) => value.trim().toLocaleUpperCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
const branchKey = (value: string) => {
  const text = normalize(value);
  const match = text.match(/^102\.500\.0*(\d+)$/) ?? text.match(/^0*(\d+)(?:\s*SUBE)?$/);
  return match ? String(Number(match[1])) : text;
};
export function terminalKind(title: string): TerminalKind | null {
  const text = normalize(title);
  return text === "SP" ? "SP" : text === "TABLET" ? "TABLET" : text === "IOT" ? "IOT" : null;
}
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(cell); cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function aggregateTerminalDetails(csv: string, scope: Scope): TerminalDetails {
  const groups: Record<TerminalKind, Map<string, TerminalModel>> = { SP: new Map(), TABLET: new Map(), IOT: new Map() };
  const ids = 'personnelIds' in scope ? new Set(scope.personnelIds.map(id => id.trim().toLowerCase()).filter(Boolean)) : null;
  const flag = (value: string) => ["1", "EVET", "TRUE", "E"].includes(normalize(value));
  for (const row of parseCsv(csv).slice(1)) {
    if (!('company' in scope) && (ids ? !ids.has((row[47] ?? '').trim().toLowerCase()) : !('storeCode' in scope) || !scope.storeCode.trim() || branchKey(row[0] ?? '') !== branchKey(scope.storeCode))) continue;
    const category = normalize(row[2] ?? '');
    const kind: TerminalKind | null = category === 'SMARTPHONE' ? 'SP' : category === 'TABLET' ? 'TABLET' : category === 'AKSESUAR' ? 'IOT' : null;
    if (!kind) continue;
    const model = (row[21] ?? '').trim() || 'Model belirtilmemiş';
    const modelKey = normalize(model);
    const existing = groups[kind].get(modelKey) ?? { model, count: 0, focus: false, star: false };
    existing.count += 1;
    existing.focus ||= flag(row[48] ?? '');
    existing.star ||= flag(row[49] ?? '');
    groups[kind].set(modelKey, existing);
  }
  return { models: Object.fromEntries(Object.entries(groups).map(([kind, rows]) => [kind, [...rows.values()].sort((a,b) => b.count-a.count || a.model.localeCompare(b.model,'tr'))])) as TerminalDetails['models'] };
}
export async function fetchTerminalDetails(period: string, currentPeriod: string, scope: Scope): Promise<TerminalDetails | null> {
  if (period !== currentPeriod) return null;
  try {
    const response = await fetch('https://docs.google.com/spreadsheets/d/1Ppf_vGtlD6RInm0fxy3lDaV5Sy3LWggkH6Gw1wgciuA/gviz/tq?tqx=out:csv&gid=1435936477', { cache: 'no-store' });
    if (!response.ok) throw new Error('Unavailable');
    const csv = await response.text();
    const result = aggregateTerminalDetails(csv, scope);
    if ('company' in scope) {
      result.stores = Object.fromEntries([...new Set(scope.storeCodes ?? [])].map(storeCode => [storeCode, aggregateTerminalDetails(csv, { storeCode })]));
    }
    return result;
  } catch {
    return { models: { SP: [], TABLET: [], IOT: [] }, error: 'Cihaz model detayları şu anda alınamıyor. Lütfen daha sonra yenileyin.' };
  }
}
