"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import type { ImportConstants, ImportOptions, SheetImportDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { BackLink } from "@/components/back-link";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { StatusBadge } from "@/components/status-badge";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useCustomFields } from "@/features/contacts/reference";
import { useApplyImport, useCheckImport } from "@/features/imports/hooks";
import { IMPORT_JOB_STATUS, importStatusLabel } from "@/features/imports/status";
import { ImportProgressPage } from "@/features/imports/components/import-progress-page";
import { MapAndOptions } from "@/features/imports/components/import-wizard";
import type { MappingState } from "@/features/imports/components/mapping-step";
import { SHEET_DEFAULT_OPTIONS } from "@/features/imports/components/options-step";
import { useJob } from "@/features/jobs/hooks";
import { useCancelImport, useSheetImport } from "../hooks";
import { CheckResult } from "./check-result";

/** One sheet import, shown as whatever step it is at: waiting, mapping, checking, deciding, importing. */
export function SheetImportPage({ id }: { id: string }) {
  const q = useSheetImport(id);
  if (q.isError) return <ProblemError error={q.error} />;
  if (q.isPending) return <Skeleton className="h-64 w-full" />;
  const imp = q.data;
  const back = imp.sheetSourceId ? `/data-import/${imp.sheetSourceId}` : "/data-import";
  if (["queued", "running", "succeeded", "failed", "cancelled"].includes(imp.status)) return <ImportProgressPage id={id} backHref={back} backLabel={imp.sourceLabel ?? "Sheet"} />;
  return (
    <div className="space-y-6">
      <BackLink href={back}>{imp.sourceLabel ?? "Sheet"}</BackLink>
      <PageHeader
        title={`${imp.sourceLabel ?? "Sheet"} / ${imp.sheetTab ?? ""}`}
        description={[imp.fromRow && imp.toRow ? `sheet rows ${formatCount(imp.fromRow)}–${formatCount(imp.toRow)}` : null, `queued ${formatDateTime(imp.createdAt)}`].filter(Boolean).join(" · ")}
        meta={<StatusBadge status={IMPORT_JOB_STATUS[imp.status]} kind="job" label={importStatusLabel(imp.status)} />}
        actions={
          <>
            {imp.jobId ? <Button variant="ghost" size="sm" asChild><Link href={`/jobs?job=${imp.jobId}`}>Job details</Link></Button> : null}
            <CancelButton imp={imp} />
          </>
        }
      />
      {imp.headerChanged ? (
        <p className="flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50/60 p-3 text-sm dark:border-amber-800/60 dark:bg-amber-950/30">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
          <span>The header row of this tab is different from the last import. Check the mapping below before importing.</span>
        </p>
      ) : null}
      {imp.error && imp.status !== "failed" ? <ProblemError error={new Error(imp.error)} title="The saved mapping could not be used" compact /> : null}
      {imp.status === "reading" ? <Waiting imp={imp} /> : null}
      {imp.status === "uploaded" || imp.status === "mapped" ? <MapStep imp={imp} /> : null}
      {imp.status === "checking" ? <Checking imp={imp} /> : null}
      {imp.status === "checked" ? <Decide imp={imp} /> : null}
    </div>
  );
}

/** Stops an import at any step before leads are written; nothing is imported by cancelling. */
function CancelButton({ imp }: { imp: SheetImportDto }) {
  const cancel = useCancelImport();
  return (
    <Button variant="outline" size="sm" onClick={() => cancel.mutateAsync(imp.id).then(() => toast.success("Cancelled. Nothing was imported.")).catch((e: unknown) => toast.error(errorMessage(e)))} disabled={cancel.isPending}>
      Cancel this import
    </Button>
  );
}

function Waiting({ imp }: { imp: SheetImportDto }) {
  const ahead = imp.queuePosition ?? 0;
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5 text-sm">
        <span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" aria-hidden />{ahead ? `Waiting in the queue: ${formatCount(ahead)} ${ahead === 1 ? "tab is" : "tabs are"} ahead.` : "Reading the tab from Google…"} This page updates by itself. Nothing is imported until you press Import on the review step.</span>
      </CardContent>
    </Card>
  );
}

/** Map once; the mapping is remembered on the sheet for every later tab and import. */
function MapStep({ imp }: { imp: SheetImportDto }) {
  const defs = useCustomFields();
  const check = useCheckImport(imp.id);
  const [mapping, setMapping] = useState<MappingState>(() => imp.mapping ?? imp.suggestedMapping ?? Object.fromEntries(imp.headers.map((h) => [h, null])));
  const [options, setOptions] = useState<ImportOptions>(() => ({ ...SHEET_DEFAULT_OPTIONS, ...(imp.options ?? {}) }));
  const [constants, setConstants] = useState<ImportConstants>(() => imp.constants ?? {});
  useEffect(() => { if (imp.mapping) setMapping(imp.mapping); }, [imp.mapping]);
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <p className="text-sm text-muted-foreground">
          {formatCount(imp.rowCountEstimate ?? 0)} new rows were read. Map the columns you want, add fixed values for anything the sheet lacks (for example Primary Lead Source), then check every row. Nothing is written to contacts until you press Import on the next step.
        </p>
        <MapAndOptions
          imp={imp} mapping={mapping} setMapping={setMapping} options={options} setOptions={setOptions} constants={constants} setConstants={setConstants}
          customFields={defs.data ?? []} submitLabel="Check all rows"
          onValidated={() => check.mutateAsync().then(() => toast.success("Checking every row…")).catch((e: unknown) => toast.error(errorMessage(e)))}
        />
        {check.isError ? <ProblemError error={check.error} compact /> : null}
      </CardContent>
    </Card>
  );
}

function Checking({ imp }: { imp: SheetImportDto }) {
  const job = useJob(imp.jobId);
  const total = job.data?.total ?? imp.rowCountEstimate ?? 0;
  const processed = job.data?.processed ?? 0;
  return (
    <Card>
      <CardContent className="space-y-3 p-5">
        <p className="inline-flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" aria-hidden />Checking {formatCount(processed)} / {formatCount(total)} rows against the CRM…</p>
        <Progress value={total ? Math.round((processed / total) * 100) : 0} aria-label="Check progress" />
        {job.isError ? <ProblemError error={job.error} compact /> : null}
      </CardContent>
    </Card>
  );
}

/** The check is in; a person decides. Import writes only the new leads. */
function Decide({ imp }: { imp: SheetImportDto }) {
  const apply = useApplyImport(imp.id);
  const [remap, setRemap] = useState(false);
  const ready = imp.checkCounts?.["insert"] ?? 0;
  const conflicts = imp.checkCounts?.["conflict"] ?? 0;
  if (remap) return <MapStep imp={imp} />;
  return (
    <Card>
      <CardContent className="space-y-5 p-5">
        <CheckResult imp={imp} />
        {conflicts ? <p className="text-sm text-destructive">{formatCount(conflicts)} rows clash with two different contacts. They are left out; import the rest or fix them in the sheet first.</p> : null}
        {apply.isError ? <ProblemError error={apply.error} compact /> : null}
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="ghost" onClick={() => setRemap(true)}><ArrowLeft className="size-4" aria-hidden /> Change mapping</Button>
          <Button onClick={() => apply.mutateAsync().then(() => toast.success("Import started")).catch((e: unknown) => toast.error(errorMessage(e)))} disabled={apply.isPending || ready === 0}>
            {apply.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />} Import {formatCount(ready)} new {ready === 1 ? "lead" : "leads"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
