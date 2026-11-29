import type { Metadata } from "next";
import { OverviewDashboard } from "@/features/overview/overview-dashboard";

export const metadata: Metadata = { title: "Overview" };

export default function OverviewPage() {
  return <OverviewDashboard />;
}
