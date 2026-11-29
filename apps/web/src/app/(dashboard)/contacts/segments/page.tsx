import type { Metadata } from "next";
import { SegmentsPage } from "@/features/segments/components/segments-page";

export const metadata: Metadata = { title: "Segments" };

export default function Page() {
  return <SegmentsPage />;
}
