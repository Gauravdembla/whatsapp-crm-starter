import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { ImportProgressPage } from "@/features/imports/components/import-progress-page";

export const metadata: Metadata = { title: "Import" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireRole roles={["admin", "manager"]}>
      <ImportProgressPage id={id} />
    </RequireRole>
  );
}
