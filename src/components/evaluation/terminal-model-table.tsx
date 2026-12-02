import type { TerminalDetails, TerminalKind } from "@/lib/terminal-sales-details";

export function TerminalModelTable({ details, kind }: { details: TerminalDetails; kind: TerminalKind }) {
  const rows = details.models[kind];
  return <div className="goal-product-point-table-wrap" style={{ padding: "12px 16px", color: "#17344d", background: "#f4f8fb" }}>
    {details.error ? <p role="status" style={{ color: "#17344d", fontWeight: 600, opacity: 1 }}>{details.error}</p> : rows.length ? <table className="goal-product-point-table">
      <thead><tr><th>Cihaz modeli</th><th>Satış adedi</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.model}><td>
        {row.star ? <span title="Ayın yıldızı" aria-label="Ayın yıldızı">⭐ </span> : null}
        {row.focus ? <span title="Odak cihaz" aria-label="Odak cihaz">🎯 </span> : null}
        {row.model}</td><td>{row.count.toLocaleString("tr-TR")}</td></tr>)}</tbody>
    </table> : <p style={{ color: "#17344d", fontWeight: 600, opacity: 1 }}>Bu kategoride cihaz satış detayı bulunamadı.</p>}
    <small>⭐ Ayın yıldızı · 🎯 Odak cihaz</small>
  </div>;
}
