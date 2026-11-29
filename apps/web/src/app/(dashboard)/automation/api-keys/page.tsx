import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { ApiKeysPage } from "@/features/api-keys/components/api-keys-page";

export const metadata: Metadata = { title: "API keys" };

export default function Page() {
  return (
    <RequireRole roles={["admin"]}>
      <ApiKeysPage />
    </RequireRole>
  );
}
