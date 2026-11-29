import type { Metadata } from "next";
import { SenderLogPage } from "@/features/campaigns/components/sender-log-page";

export const metadata: Metadata = { title: "Sender log" };

export default function Page() {
  return <SenderLogPage />;
}
