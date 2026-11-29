import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { SourceTabsPage } from "@/features/data-import/components/source-tabs-page";

export const metadata: Metadata = { title: "Sheet" };

export default async function Page({ params }: { params: Promise<{ sourceId: string }> }) {
  const { sourceId } = await params;
  return (
    <RequireRole roles={["admin", "manager"]}>
      <SourceTabsPage sourceId={sourceId} />
    </RequireRole>
  );
}
