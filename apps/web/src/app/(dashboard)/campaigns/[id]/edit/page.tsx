import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { CampaignWizard } from "@/components/campaign-wizard/campaign-wizard";

export const metadata: Metadata = { title: "Edit campaign" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireRole roles={["admin", "manager"]}>
      <CampaignWizard campaignId={id} />
    </RequireRole>
  );
}
