"use client";

import { PageCrash } from "@/components/page-crash";

export default function DashboardError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <PageCrash {...props} />;
}
