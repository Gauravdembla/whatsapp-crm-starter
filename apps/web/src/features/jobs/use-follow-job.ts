"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { useJob } from "./hooks";
import { firstLine } from "./labels";

/**
 * Follows a job started from a button and says how it ended, so "queued" is never the last word on
 * work that may fail minutes later in the background.
 */
export function useFollowJob(label: string, onFinished?: () => void) {
  const router = useRouter();
  const [id, setId] = useState<string | null>(null);
  const job = useJob(id);
  const status = job.data?.status;

  useEffect(() => {
    if (!id) return;
    if (job.isError) {
      toast.error(`Couldn't check on the ${label.toLowerCase()}`, { description: `${errorMessage(job.error)} It may still be running — see the Jobs page.` });
      setId(null);
      return;
    }
    if (!status || status === "queued" || status === "running") return;
    const details = { label: "Details", onClick: () => router.push(`/jobs?job=${id}`) };
    if (status === "succeeded") toast.success(`${label} finished`);
    else if (status === "failed") toast.error(`${label} failed`, { description: firstLine(job.data?.error) ?? undefined, action: details, duration: 15_000 });
    else toast.warning(`${label} was cancelled`, { action: details });
    setId(null);
    onFinished?.();
  }, [id, status, job.isError, job.error, job.data?.error, label, router, onFinished]);

  return { follow: setId, following: id !== null };
}
