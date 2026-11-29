"use client";

import { Ban, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useCancelJob, useJob } from "@/features/jobs/hooks";
import { jobTypeLabel } from "@/features/jobs/labels";
import { useHasRole } from "@/components/auth/require-role";
import { StatusBadge } from "@/components/status-badge";
import { ProblemError } from "@/components/problem-error";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CopyButton } from "@/components/copy-button";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatDuration } from "@/lib/format/date";
import { errorMessage } from "@/lib/api/problem";
import { progressPct } from "./jobs-page";

export function JobDrawer({ jobId, onClose }: { jobId: string | null; onClose: () => void }) {
  const q = useJob(jobId);
  const cancel = useCancelJob();
  const canCancel = useHasRole(["admin", "manager"]);
  const job = q.data;
  const pct = job ? progressPct(job) : 0;

  return (
    <Sheet open={jobId !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            {job ? jobTypeLabel(job.type) : <Skeleton className="h-5 w-40" />}
            {job ? <StatusBadge status={job.status} kind="job" /> : null}
          </SheetTitle>
          <SheetDescription className="flex items-center gap-1 font-mono text-xs">
            {jobId}
            {jobId ? <CopyButton value={jobId} label="Copy job ID" /> : null}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-6 overflow-y-auto px-4">
          {q.isError ? <ProblemError error={q.error} /> : null}
          {job ? (
            <>
              <section className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Progress</span>
                  <span className="tabular-nums">{pct === null ? "Running…" : `${pct}%`}</span>
                </div>
                <Progress value={pct ?? 0} aria-label="Job progress" />
                <p className="text-xs text-muted-foreground">
                  {formatCount(job.processed)} processed{job.total ? ` of ${formatCount(job.total)}` : ""}
                  {job.failed ? <span className="text-destructive"> · {formatCount(job.failed)} failed</span> : null}
                </p>
              </section>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <Field label="Created" value={formatDateTime(job.createdAt)} />
                <Field label="Started" value={formatDateTime(job.startedAt)} />
                <Field label="Finished" value={formatDateTime(job.finishedAt)} />
                <Field label="Duration" value={job.startedAt ? formatDuration(job.startedAt, job.finishedAt ?? undefined) : "—"} />
                <Field label="Created by" value={job.createdBy ? <span title={job.createdBy}>A team member</span> : "System"} />
              </dl>

              {job.error ? (
                <section>
                  <h4 className="mb-1 text-sm font-medium text-destructive">Error</h4>
                  <pre className="overflow-x-auto rounded-md bg-destructive/10 p-3 text-xs whitespace-pre-wrap text-destructive">{job.error}</pre>
                </section>
              ) : null}

              <JsonBlock title="Settings it ran with (technical)" value={job.params} />
              {job.result ? <JsonBlock title="Result (technical)" value={job.result} /> : null}
            </>
          ) : q.isPending ? (
            <div className="space-y-3">
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          ) : null}
        </div>

        {job && job.status === "queued" && canCancel ? (
          <SheetFooter>
            <ConfirmDialog
              title="Cancel this job?"
              description="Queued work will not start. Jobs that are already running cannot be cancelled."
              confirmLabel="Cancel job"
              destructive
              trigger={
                <Button variant="outline" disabled={cancel.isPending}>
                  {cancel.isPending ? <Loader2 className="size-4 animate-spin" /> : <Ban className="size-4" />} Cancel job
                </Button>
              }
              onConfirm={() =>
                cancel
                  .mutateAsync(job.id)
                  .then(() => toast.success("Job cancelled"))
                  .catch((e: unknown) => toast.error(errorMessage(e)))
              }
            />
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
    </div>
  );
}

function JsonBlock({ title, value }: { title: string; value: Record<string, unknown> }) {
  const empty = Object.keys(value).length === 0;
  return (
    <section>
      <h4 className="mb-1 text-sm font-medium">{title}</h4>
      {empty ? <p className="text-xs text-muted-foreground">None</p> : <pre className="max-h-64 overflow-auto rounded-md bg-muted p-3 font-mono text-xs">{JSON.stringify(value, null, 2)}</pre>}
    </section>
  );
}
