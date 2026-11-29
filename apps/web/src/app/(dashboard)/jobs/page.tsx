import type { Metadata } from "next";
import { Suspense } from "react";
import { JobsPage } from "@/features/jobs/components/jobs-page";

export const metadata: Metadata = { title: "Jobs" };

export default function Page() {
  return (
    <Suspense>
      <JobsPage />
    </Suspense>
  );
}
