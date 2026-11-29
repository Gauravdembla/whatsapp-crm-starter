import type { Metadata } from "next";
import { Suspense } from "react";
import { RepliesPage } from "@/features/replies/components/replies-page";

export const metadata: Metadata = { title: "Replies" };

export default function Page() {
  return (
    <Suspense>
      <RepliesPage />
    </Suspense>
  );
}
