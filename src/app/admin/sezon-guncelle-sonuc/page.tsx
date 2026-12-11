import Link from "next/link";
import { requireAdminAccess } from "@/lib/auth/require-admin";
import { importAllActiveSeasonSalesAction } from "@/app/admin/actions";
import { SeasonSheetSaveButton } from "@/components/admin/season-sales-controls";

export const maxDuration = 300;

export default async function SeasonUpdateResult({searchParams}: {
  searchParams?: Promise<{message?: string; type?: string; seasonId?: string; entryMonth?: string}>
}) {
  await requireAdminAccess();
  const params = await searchParams;
  const month = params?.entryMonth ?? "";
  const seasonId = params?.seasonId ?? "";
  const query = new URLSearchParams({seasonId, entryMonth: month});
  return <main>
    <h1 className="page-title">Sezon güncelleme sonucu</h1>
    {params?.message ? <div role="status" className={`message-box ${params.type === "error" ? "error-box" : "success-box"}`}>
      {params.message}
    </div> : <p>Henüz bir güncelleme sonucu bulunmuyor.</p>}
    <section className="admin-card">
      <p>Seçili ay: <strong>{month || "Seçilmedi"}</strong></p>
      <Link className="tiny-button approve" href={`/admin/sezon-satislari?${query}`} prefetch={false}>Güncel sezon tablosunu aç</Link>
      {month ? <form action={importAllActiveSeasonSalesAction} className="admin-form">
        <input type="hidden" name="redirectTo" value="/admin/sezon-guncelle-sonuc" />
        <input type="hidden" name="seasonId" value={seasonId} />
        <input type="hidden" name="entryMonth" value={month} />
        <div className="auth-actions"><SeasonSheetSaveButton allActive /></div>
      </form> : null}
    </section>
  </main>;
}
