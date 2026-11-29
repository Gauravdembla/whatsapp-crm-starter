import type { Metadata } from "next";
import { CampaignMonitor } from "@/features/campaigns/components/campaign-monitor";

export const metadata: Metadata = { title: "Campaign" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampaignMonitor id={id} />;
}
