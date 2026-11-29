import type { Metadata } from "next";
import { WabaNumbersPage } from "@/features/campaigns/components/waba-numbers-page";

export const metadata: Metadata = { title: "WABA numbers" };

export default function Page() {
  return <WabaNumbersPage />;
}
