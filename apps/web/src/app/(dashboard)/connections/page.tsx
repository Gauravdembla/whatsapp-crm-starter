import type { Metadata } from "next";
import { Suspense } from "react";
import { RequireRole } from "@/components/auth/require-role";
import { ConnectionsPage } from "@/features/connections/components/connections-page";

export const metadata: Metadata = { title: "Connections" };

export default function Page() {
  return (
    <RequireRole roles={["admin", "manager"]}>
      <Suspense>
        <ConnectionsPage />
      </Suspense>
    </RequireRole>
  );
}
