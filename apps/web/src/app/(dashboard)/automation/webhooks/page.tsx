import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { WebhooksPage } from "@/features/webhooks/components/webhooks-page";

export const metadata: Metadata = { title: "Webhooks" };

export default function Page() {
  return (
    <RequireRole roles={["admin", "manager"]}>
      <WebhooksPage />
    </RequireRole>
  );
}
