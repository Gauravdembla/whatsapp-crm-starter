import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { DeliveriesPage } from "@/features/webhooks/components/deliveries-page";

export const metadata: Metadata = { title: "Webhook deliveries" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireRole roles={["admin", "manager"]}>
      <DeliveriesPage id={id} />
    </RequireRole>
  );
}
