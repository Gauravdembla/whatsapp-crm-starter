import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { MetaAppsPage } from "@/features/meta-apps/components/meta-apps-page";

export const metadata: Metadata = { title: "Meta apps" };

export default function Page() {
  return (
    <RequireRole roles={["admin"]}>
      <MetaAppsPage />
    </RequireRole>
  );
}
