import type { Metadata } from "next";
import { Suspense } from "react";
import { CampaignReport } from "@/features/campaigns/components/campaign-report";

export const metadata: Metadata = { title: "Campaign report" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <CampaignReport id={id} />
    </Suspense>
  );
}
