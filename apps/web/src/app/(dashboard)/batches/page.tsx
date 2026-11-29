import type { Metadata } from "next";
import { BatchRunsPage } from "@/features/batches/components/batch-runs-page";

export const metadata: Metadata = { title: "Batches" };

export default function Page() {
  return <BatchRunsPage />;
}
