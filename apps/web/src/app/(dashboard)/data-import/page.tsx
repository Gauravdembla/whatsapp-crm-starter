import type { Metadata } from "next";
import { Suspense } from "react";
import { RequireRole } from "@/components/auth/require-role";
import { SourcesListPage } from "@/features/data-import/components/sources-list-page";

export const metadata: Metadata = { title: "Data Import" };

export default function Page() {
  return (
    <RequireRole roles={["admin", "manager"]}>
      <Suspense>
        <SourcesListPage />
      </Suspense>
    </RequireRole>
  );
}
