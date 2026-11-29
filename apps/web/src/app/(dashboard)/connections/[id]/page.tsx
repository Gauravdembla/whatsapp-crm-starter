import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { ConnectionDetail } from "@/features/connections/components/connection-detail";

export const metadata: Metadata = { title: "Connection" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireRole roles={["admin", "manager"]}>
      <ConnectionDetail id={id} />
    </RequireRole>
  );
}
