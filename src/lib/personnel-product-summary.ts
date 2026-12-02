export type PersonnelProduct = { product: string; quantity: number };
export type PersonnelProductSummary = { rows: PersonnelProduct[]; error?: string };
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

export function summarizePersonnelProducts(csv: string, personnelIds: string[]): PersonnelProduct[] {
  const ids = new Set(personnelIds.map(id => id.trim().toLowerCase()).filter(Boolean));
  if (!ids.size) return [];
  const [headers = [], ...data] = parseCsv(csv);
  // D:N and P:U are product counts. O/V totals and W points are not products.
  const columns = [...Array.from({ length: 11 }, (_, i) => i + 3), ...Array.from({ length: 6 }, (_, i) => i + 15)];
  const totals = new Map<number, number>();
  let matched = false;
  for (const row of data) {
    if (!ids.has((row[23] ?? '').trim().toLowerCase())) continue;
    matched = true;
    for (const column of columns) {
      const raw = (row[column] ?? '').trim().replace(/\s/g, '');
      if (raw && !/^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,0+)?$/.test(raw)) throw new Error('Invalid product count');
      const quantity = raw ? Number(raw.replace(/\./g, '').replace(',', '.')) : 0;
      totals.set(column, (totals.get(column) ?? 0) + quantity);
    }
  }
  return matched ? columns.filter(column => headers[column]?.trim()).map(column => ({ product: headers[column].trim(), quantity: totals.get(column) ?? 0 })) : [];
}
export async function fetchPersonnelProductSummary(personnelIds: string[]): Promise<PersonnelProductSummary> {
  if (!personnelIds.some(id => id.trim())) return { rows: [] };
  try {
    const response = await fetch('https://docs.google.com/spreadsheets/d/1Ppf_vGtlD6RInm0fxy3lDaV5Sy3LWggkH6Gw1wgciuA/gviz/tq?tqx=out:csv&gid=1454341000', { cache: 'no-store' });
    if (!response.ok) throw new Error('Unavailable');
    return { rows: summarizePersonnelProducts(await response.text(), personnelIds) };
  } catch {
    return { rows: [], error: 'Ürün gerçekleşenleri şu anda alınamıyor. Lütfen daha sonra yenileyin.' };
  }
}
