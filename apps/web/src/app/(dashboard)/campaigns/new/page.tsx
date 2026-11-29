import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { CampaignWizard } from "@/components/campaign-wizard/campaign-wizard";

export const metadata: Metadata = { title: "New campaign" };

export default async function Page({ searchParams }: { searchParams: Promise<{ duplicate?: string }> }) {
  const { duplicate } = await searchParams;
  return (
    <RequireRole roles={["admin", "manager"]}>
      <CampaignWizard duplicateFrom={duplicate} />
    </RequireRole>
  );
}
