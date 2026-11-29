import type { Metadata } from "next";
import { RunDetail } from "@/features/batches/components/run-detail";

export const metadata: Metadata = { title: "Batch run" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RunDetail id={id} />;
}
