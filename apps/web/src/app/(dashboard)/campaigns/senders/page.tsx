import type { Metadata } from "next";
import { Suspense } from "react";
import { SenderUsagePage } from "@/features/campaigns/components/sender-usage-page";

export const metadata: Metadata = { title: "Sender usage" };

export default function Page() {
  return (
    <Suspense>
      <SenderUsagePage />
    </Suspense>
  );
}
