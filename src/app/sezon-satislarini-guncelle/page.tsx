import { redirect } from "next/navigation";
import { requireAdminAccess } from "@/lib/auth/require-admin";
import { canOpenSeasonUpdate } from "@/lib/season-update-access";
import { importAllActiveSeasonSalesAction } from "@/app/admin/actions";
import { SeasonSheetSaveButton } from "@/components/admin/season-sales-controls";

export const maxDuration = 300;

async function updateSeasons(formData: FormData) {
  "use server";
  const {user, profile} = await requireAdminAccess();
  if (!canOpenSeasonUpdate(user.id, profile.approval)) redirect("/");
  formData.set("redirectTo", "/sezon-satislarini-guncelle");
  await importAllActiveSeasonSalesAction(formData);
}

export default async function SeasonUpdatePage({searchParams}: {searchParams?: Promise<{entryMonth?: string; message?: string; type?: string}>}) {
  const {user, profile} = await requireAdminAccess();
  if (!canOpenSeasonUpdate(user.id, profile.approval)) redirect("/");
  const params = await searchParams;
  const now = new Intl.DateTimeFormat("sv-SE", {timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit"}).format(new Date());
  const month = /^\d{4}-\d{2}$/.test(params?.entryMonth ?? "") ? params!.entryMonth! : now;
  return <main>
    <h1 className="page-title">Sezon satışlarını güncelle</h1>
    <p className="page-subtitle">Seçtiğiniz ayın tüm aktif sezon satışlarını Google Sheet’ten çeker ve kaydeder.</p>
    {params?.message ? <div role="status" className={`message-box ${params.type === "error" ? "error-box" : "success-box"}`}>{params.message}</div> : null}
    <section className="admin-card">
      <form action={updateSeasons} className="admin-form">
        <label className="field"><span>Güncellenecek ay</span><input type="month" name="entryMonth" defaultValue={month} required /></label>
        <p>Yalnızca seçili ay ve aktif sezonlar güncellenir. Diğer aylar ve pasif sezonlar değişmez.</p>
        <div className="auth-actions"><SeasonSheetSaveButton allActive /></div>
      </form>
    </section>
  </main>;
}
