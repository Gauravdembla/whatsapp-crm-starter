import type { Metadata } from "next";
import { Suspense } from "react";
import { RequireRole } from "@/components/auth/require-role";
import { AuditLogPage } from "@/features/audit/components/audit-log-page";

export const metadata: Metadata = { title: "Audit log" };

export default function Page() {
  return (
    <RequireRole roles={["admin"]}>
      <Suspense>
        <AuditLogPage />
      </Suspense>
    </RequireRole>
  );
}
