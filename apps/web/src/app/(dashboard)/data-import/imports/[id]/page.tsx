import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { SheetImportPage } from "@/features/data-import/components/sheet-import-page";

export const metadata: Metadata = { title: "Sheet import" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireRole roles={["admin", "manager"]}>
      <SheetImportPage id={id} />
    </RequireRole>
  );
}
