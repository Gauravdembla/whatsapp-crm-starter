import type { Metadata } from "next";
import { Suspense } from "react";
import { WebinarsPage } from "@/features/webinars/components/webinars-page";

export const metadata: Metadata = { title: "Webinars" };

export default function Page() {
  return (
    <Suspense>
      <WebinarsPage />
    </Suspense>
  );
}
