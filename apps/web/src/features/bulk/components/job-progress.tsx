"use client";

import Link from "next/link";
import { useState } from "react";
import { Download, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import type { JobDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { downloadFile } from "@/lib/download";
import { StatusBadge } from "@/components/status-badge";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { progressPct } from "@/features/jobs/components/jobs-page";
import type { TrackedBulkJob } from "../hooks";

function DownloadExport({ exportId }: { exportId: string }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const name = await downloadFile(`/v1/exports/${exportId}/download`, `contacts-${exportId}.csv`);
      toast.success(`Downloaded ${name}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" variant="outline" onClick={run} disabled={busy}>
      {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} Download CSV
    </Button>
  );
}

interface JobProgressProps {
  tracked: TrackedBulkJob;
  job: JobDto | undefined;
  error?: unknown;
  onDismiss: () => void;
}

/** Inline progress for a bulk job, polled from `/v1/jobs/:id` while it runs. */
export function JobProgress({ tracked, job, error, onDismiss }: JobProgressProps) {
  const pct = job ? progressPct(job) : 0;
  const done = job && (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled");
  return (
    <div className="rounded-lg border bg-card p-3 text-sm" role="status" aria-live="polite">
      <div className="flex items-center gap-2">
        <span className="font-medium">{tracked.label}</span>
        {job ? <StatusBadge status={job.status} kind="job" /> : <StatusBadge status="queued" kind="job" />}
        <span className="text-xs text-muted-foreground tabular-nums">
          {job ? `${formatCount(job.processed)}${job.total ? ` / ${formatCount(job.total)}` : ""}` : tracked.estimatedTotal !== null ? `≈ ${formatCount(tracked.estimatedTotal)} contacts` : ""}
          {job?.failed ? <span className="text-destructive"> · {formatCount(job.failed)} failed</span> : null}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {tracked.exportId && job?.status === "succeeded" ? <DownloadExport exportId={tracked.exportId} /> : null}
          <Link href={`/jobs?job=${tracked.jobId}`} className="text-xs text-muted-foreground hover:underline">
            View job
          </Link>
        </span>
        {done ? (
          <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={onDismiss}>
            <X className="size-3.5" />
          </Button>
        ) : null}
      </div>
      <Progress value={pct ?? (job?.status === "running" ? undefined : 0)} className="mt-2 h-1.5" aria-label="Job progress" />
      {job?.error ? <p className="mt-2 text-xs text-destructive">{job.error}</p> : null}
      {error ? <ProblemError error={error} compact className="mt-2" /> : null}
    </div>
  );
}
