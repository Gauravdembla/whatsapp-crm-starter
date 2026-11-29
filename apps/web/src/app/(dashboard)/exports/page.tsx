import type { Metadata } from "next";
import { ExportsPage } from "@/features/exports/components/exports-page";

export const metadata: Metadata = { title: "Exports" };

export default function Page() {
  return <ExportsPage />;
}
