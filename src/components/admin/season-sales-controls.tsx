"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

export function SeasonSalesFilters({ children }: { children: ReactNode }) {
  return (
    <form className="admin-form" method="get" action="/admin/sezon-satislari"
      onChange={event => {
        if (event.currentTarget.checkValidity()) event.currentTarget.requestSubmit();
      }}>
      {children}
      <noscript><button className="tiny-button approve" type="submit">Seçili ayı aç</button></noscript>
    </form>
  );
}

export function SeasonSheetSaveButton({ allActive = false }: { allActive?: boolean }) {
  const { pending } = useFormStatus();
  return <button className="tiny-button approve" type="submit" disabled={pending} aria-busy={pending}>
    {pending ? "Veriler çekiliyor ve kaydediliyor…" : allActive ? "Tüm aktif sezonları çek ve kaydet" : "Google Sheet’ten çek ve kaydet"}
  </button>;
}
