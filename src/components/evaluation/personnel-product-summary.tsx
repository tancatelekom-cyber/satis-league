import { fetchPersonnelProductSummary } from "@/lib/personnel-product-summary";

export async function PersonnelProductSummary({ personnelIds }: { personnelIds: string[] }) {
  const summary = await fetchPersonnelProductSummary(personnelIds);
  return <section className="goal-company-trend-panel" aria-label="Ürün bazlı gerçekleşenler">
    <div className="goal-live-prime-head"><h3>Ürün Bazlı Gerçekleşenler</h3></div>
    <div className="goal-product-point-table-wrap" style={{ padding: "12px 16px", background: "#f4f8fb", color: "#17344d" }}>
      {summary.error || !summary.rows.length ? <p role="status" style={{ color: "#17344d", fontWeight: 600 }}>{summary.error ?? "Bu personele ait ürün gerçekleşeni bulunamadı."}</p> :
        <table className="goal-product-point-table"><thead><tr><th style={{ textAlign: "left" }}>Ürün</th><th>Adet</th></tr></thead>
          <tbody>{summary.rows.map(row => <tr key={row.product}><th scope="row" style={{ textAlign: "left" }}>{row.product}</th><td>{row.quantity.toLocaleString("tr-TR")}</td></tr>)}</tbody>
        </table>}
    </div>
  </section>;
}
