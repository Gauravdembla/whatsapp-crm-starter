"use client";

import Link from "next/link";
import { useState } from "react";
import { Download, Loader2, Users } from "lucide-react";
import { toast } from "sonner";
import type { ImportDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatDuration } from "@/lib/format/date";
import { downloadFile } from "@/lib/download";
import { ProblemError } from "@/components/problem-error";
import { StatusBadge } from "@/components/status-badge";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { LIFECYCLE_LABEL } from "@/features/contacts/components/lifecycle-badge";
import { formatBytes } from "@/components/import-wizard/dropzone";
import { BackLink } from "@/components/back-link";
import { PageHeader } from "@/components/page-header";
import { useJob } from "@/features/jobs/hooks";
import { importsApi } from "../api";
import { useImport } from "../hooks";
import { IMPORT_JOB_STATUS, importStatusLabel } from "../status";
import { targetLabel } from "./mapping-step";
import { CONFLICT } from "./options-step";

const MATCH_LABEL: Record<string, string> = { phone: "Phone", email: "Email" };

/** Link that shows what the import wrote: created since the import started, in the chosen lifecycle. */
function importedContactsHref(imp: ImportDto) {
  const and = [{ field: "created_at", op: "gte", value: imp.createdAt }];
  const params = new URLSearchParams();
  if (imp.options?.lifecycle) params.set("lifecycle", imp.options.lifecycle);
  params.set("f", JSON.stringify({ and }));
  return `/contacts?${params.toString()}`;
}

export function ImportProgressPage({ id, backHref = "/contacts/import", backLabel = "All imports" }: { id: string; backHref?: string; backLabel?: string }) {
  const q = useImport(id);
  const job = useJob(q.data?.jobId ?? null);
  const [downloading, setDownloading] = useState(false);
  if (q.isError) return <ProblemError error={q.error} />;
  if (q.isPending) return <Skeleton className="h-64 w-full" />;
  const imp = q.data;
  const j = job.data;
  const processed = j?.processed ?? imp.inserted + imp.updated + imp.skipped + imp.errored;
  const total = j?.total ?? imp.rowCountEstimate ?? 0;
  /** The worker can die without updating the import (a redeploy mid-run); the job then carries the verdict. */
  const jobStopped = (imp.status === "queued" || imp.status === "running") && (j?.status === "failed" || j?.status === "cancelled");
  const notStarted = imp.status === "uploaded" || imp.status === "mapped";
  const running = (imp.status === "queued" || imp.status === "running") && !jobStopped;
  const pct = imp.status === "succeeded" ? 100 : total ? Math.min(100, Math.round((processed / total) * 100)) : null;

  const errorsCsv = async () => {
    setDownloading(true);
    try {
      const name = await downloadFile(importsApi.errorsCsvPath(imp.id), `import-${imp.id}-errors.csv`);
      toast.success(`Downloaded ${name}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <BackLink href={backHref}>{backLabel}</BackLink>
      <PageHeader
        title={imp.originalFilename ?? "Import"}
        meta={<StatusBadge status={jobStopped ? "failed" : IMPORT_JOB_STATUS[imp.status]} kind="job" label={importStatusLabel(imp.status, jobStopped ? j?.status : undefined)} />}
        description={[
          imp.sizeBytes ? formatBytes(imp.sizeBytes) : null,
          `started ${formatDateTime(imp.createdAt)}`,
          imp.finishedAt ? `took ${formatDuration(imp.createdAt, imp.finishedAt)}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        actions={
          <>
            {imp.errored > 0 ? (
              <Button variant="outline" size="sm" onClick={errorsCsv} disabled={downloading}>
                {downloading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} Download errors.csv
              </Button>
            ) : null}
            {imp.jobId ? (
              <Button variant="outline" size="sm" asChild>
                <Link href={`/jobs?job=${imp.jobId}`}>Job details</Link>
              </Button>
            ) : null}
            {imp.status === "succeeded" && imp.inserted + imp.updated > 0 ? (
              <Button size="sm" asChild>
                <Link href={importedContactsHref(imp)}>
                  <Users className="size-4" aria-hidden /> View imported contacts
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <Card>
        <CardContent className="space-y-3 p-5">
          <div className="flex items-center justify-between text-sm">
            <span className="inline-flex items-center gap-2">
              {running ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {importStatusLabel(imp.status, jobStopped ? j?.status : undefined)}
            </span>
            <span className="tabular-nums text-muted-foreground">
              {formatCount(processed)} / {total ? formatCount(total) : "?"} rows{pct !== null ? ` · ${pct}%` : ""}
            </span>
          </div>
          <Progress value={pct ?? 0} aria-label="Import progress" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Counter label="Inserted" value={imp.inserted} tone="text-emerald-700 dark:text-emerald-400" />
            <Counter label="Updated" value={imp.updated} tone="text-sky-700 dark:text-sky-400" />
            <Counter label="Skipped" value={imp.skipped} />
            <Counter label="Errored" value={imp.errored} tone={imp.errored ? "text-destructive" : undefined} />
          </div>
          {imp.error ? <p className="text-sm text-destructive">{imp.error}</p> : null}
          {jobStopped ? (
            <p className="text-sm text-destructive">
              {j?.error ? `The import stopped: ${j.error}` : "The import stopped before it finished — the server may have restarted."} Rows counted above were saved; start a new import for the rest, or tell the CRM team.
            </p>
          ) : null}
          {notStarted ? (
            <p className="text-sm text-muted-foreground">
              Nothing was imported: the file was uploaded but <strong>Apply</strong> was never pressed.{" "}
              <Link href="/contacts/import" className="underline">
                Start a new import
              </Link>{" "}
              and upload the file again.
            </p>
          ) : null}
          {job.isError ? <ProblemError error={job.error} compact /> : null}
        </CardContent>
      </Card>


      <Card>
        <CardHeader>
          <CardTitle className="text-base">Mapping and options</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm md:grid-cols-2">
          <dl className="divide-y">
            {Object.entries(imp.mapping ?? {}).filter(([h]) => !h.startsWith("__")).map(([h, t]) => (
              <div key={h} className="grid grid-cols-2 gap-2 py-1.5">
                <dt className="truncate text-muted-foreground">{h}</dt>
                <dd className="truncate">{t ? targetLabel(t, []) : <span className="text-muted-foreground">Skipped</span>}</dd>
              </div>
            ))}
          </dl>
          {imp.options ? (
            <dl className="divide-y">
              <Row label="Lifecycle" value={LIFECYCLE_LABEL[imp.options.lifecycle]} />
              <Row label="When a contact already exists" value={CONFLICT.find((c) => c.value === imp.options?.onConflict)?.label ?? imp.options.onConflict} />
              <Row label="Match by" value={imp.options.matchBy.map((m) => MATCH_LABEL[m] ?? m).join(", ")} />
              <Row label="Tags" value={imp.options.tags.length ? imp.options.tags.join(", ") : "—"} />
              <Row label="Skip suppressed" value={imp.options.skipSuppressed ? "Yes" : "No"} />
            </dl>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function Counter({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-md bg-muted/50 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-xl font-semibold tabular-nums ${tone ?? ""}`}>{formatCount(value)}</p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-2 gap-2 py-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
