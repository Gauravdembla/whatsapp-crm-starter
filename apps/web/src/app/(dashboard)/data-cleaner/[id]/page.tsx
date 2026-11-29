import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { CleanerRunPage } from "@/features/data-cleaner/components/cleaner-run-page";

export const metadata: Metadata = { title: "Cleaned list" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireRole roles={["admin", "manager"]}>
      <CleanerRunPage id={id} />
    </RequireRole>
  );
}
