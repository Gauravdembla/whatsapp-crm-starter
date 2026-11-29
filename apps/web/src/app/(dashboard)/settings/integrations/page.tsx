import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { IntegrationsPage } from "@/features/settings/components/integrations-page";

export const metadata: Metadata = { title: "Integrations" };

export default function Page() {
  return (
    <RequireRole roles={["admin"]}>
      <IntegrationsPage />
    </RequireRole>
  );
}
