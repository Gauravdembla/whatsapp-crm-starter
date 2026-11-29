import type { Metadata } from "next";
import { Suspense } from "react";
import { RequireRole } from "@/components/auth/require-role";
import { ImportsListPage } from "@/features/imports/components/imports-list-page";

export const metadata: Metadata = { title: "Imports" };

export default function Page() {
  return (
    <RequireRole roles={["admin", "manager"]}>
      <Suspense>
        <ImportsListPage />
      </Suspense>
    </RequireRole>
  );
}
