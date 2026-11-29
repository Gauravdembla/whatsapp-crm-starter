import type { Metadata } from "next";
import { DataUsagePage } from "@/features/batches/components/data-usage-page";

export const metadata: Metadata = { title: "Data usage" };

export default function Page() {
  return <DataUsagePage />;
}
