import type { Metadata } from "next";
import { YesCheckPage } from "@/features/webinars/components/yes-check-page";

export const metadata: Metadata = { title: "Yes-press check" };

export default function Page() {
  return <YesCheckPage />;
}
