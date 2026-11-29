"use client";

import { useState } from "react";
import { ArrowRight, Download, Loader2, Play, Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { ImportDto, StagedOutcome } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { downloadFile } from "@/lib/download";
import { formatDateTime } from "@/lib/format/date";
import { cn } from "@/lib/utils";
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
import { StagedList } from "@/features/data-import/components/check-result";
import { importsApi } from "@/features/imports/api";
import { ImportProgressPage } from "@/features/imports/components/import-progress-page";
import { MappingStep, type MappingState } from "@/features/imports/components/mapping-step";
import { useApplyImport, useCheckImport, useImport, useSetImportMapping } from "@/features/imports/hooks";
import { IMPORT_JOB_STATUS } from "@/features/imports/status";
import { cleanerStatusLabel } from "../status";
import { useJob } from "@/features/jobs/hooks";
import { useCancelImport } from "@/features/data-import/hooks";

/** the owner's sheet, step by step: what each rule took out. `info` steps change rows without removing them. */
const STEPS: { key: string; label: string; outcomes: StagedOutcome[]; info?: string }[] = [
  { key: "name", label: "Names with special characters", outcomes: ["name_special_chars"] },
  { key: "mobileSpecial", label: "Mobiles with letters or symbols", outcomes: ["mobile_special_chars"] },
  { key: "prefixed", label: "10-digit mobiles given 91", outcomes: [], info: "mobilePrefixed" },
  { key: "length", label: "Mobiles not 12 digits, or missing", outcomes: ["mobile_length"] },
  { key: "dup", label: "Duplicate mobiles", outcomes: ["duplicate_in_sheet"] },
  { key: "invalid", label: "Invalid mobiles (not 91 then 6–9)", outcomes: ["mobile_invalid"] },
  { key: "customer", label: "Customers", outcomes: ["customer"] },
  { key: "suppressed", label: "Unsubscribed", outcomes: ["suppressed"] },
  { key: "replaces", label: "Fresh data: email taken over from an older lead (deleted on import)", outcomes: [], info: "replacesOlder" },
  { key: "toCustomer", label: "Number added to a customer as their WhatsApp number (email belongs to them)", outcomes: [], info: "customerNumberAdded" },
  { key: "other", label: "Other problems", outcomes: ["conflict", "invalid_phone", "invalid_email", "missing_identity", "invalid_whatsapp", "invalid_lifecycle", "invalid_value"] },
];
const CLEAN: StagedOutcome[] = ["insert", "update", "existing"];
const sum = (imp: ImportDto, outcomes: StagedOutcome[]) => outcomes.reduce((n, o) => n + (imp.checkCounts?.[o] ?? 0), 0);

/** One pasted list at whatever step it is: pick columns, clean, review the funnel, download or import. */
export function CleanerRunPage({ id }: { id: string }) {
  const q = useImport(id);
  if (q.isError) return <ProblemError error={q.error} />;
  if (q.isPending) return <Skeleton className="h-64 w-full" />;
  const imp = q.data;
  if (["queued", "running", "succeeded", "failed", "cancelled"].includes(imp.status)) return <ImportProgressPage id={id} backHref="/data-cleaner" backLabel="Data Cleaner" />;
  const leadSource = imp.constants?.["cf.lead_source"];
  return (
    <div className="space-y-6">
      <BackLink href="/data-cleaner">Data Cleaner</BackLink>
      <PageHeader
        title={imp.originalFilename ?? "Pasted list"}
        description={[`${formatCount(imp.rowCountEstimate ?? 0)} rows`, leadSource ? `Lead Source ${leadSource}` : "no Lead Source", `pasted ${formatDateTime(imp.createdAt)}`].join(" · ")}
        meta={<StatusBadge status={IMPORT_JOB_STATUS[imp.status]} kind="job" label={cleanerStatusLabel(imp.status)} />}
        actions={<CancelButton imp={imp} />}
      />
      {imp.status === "uploaded" || imp.status === "mapped" ? <Columns imp={imp} /> : null}
      {imp.status === "checking" ? <Cleaning imp={imp} /> : null}
      {imp.status === "checked" ? <Result imp={imp} /> : null}
    </div>
  );
}

/** Stops a pasted list at any step before leads are written; nothing is imported by cancelling. */
function CancelButton({ imp }: { imp: ImportDto }) {
  const cancel = useCancelImport();
  return (
    <Button
      variant="outline" size="sm" disabled={cancel.isPending}
      onClick={() => cancel.mutateAsync(imp.id).then(() => toast.success("Cancelled. Nothing was imported.")).catch((e: unknown) => toast.error(errorMessage(e)))}
    >
      Cancel this import
    </Button>
  );
}

function Columns({ imp }: { imp: ImportDto }) {
  const defs = useCustomFields();
  const save = useSetImportMapping(imp.id);
  const check = useCheckImport(imp.id);
  const [mapping, setMapping] = useState<MappingState>(() => imp.mapping ?? imp.suggestedMapping ?? Object.fromEntries(imp.headers.map((h) => [h, null])));
  const ready = Object.values(mapping).includes("phone");
  const clean = async () => {
    try {
      await save.mutateAsync({ mapping, options: imp.options!, constants: imp.constants ?? {} });
      await check.mutateAsync();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <p className="text-sm text-muted-foreground">Check which column is the Name, Email and Mobile. Other columns are kept in the downloads as they are.</p>
        <MappingStep imp={imp} customFields={defs.data ?? []} mapping={mapping} onChange={setMapping} />
        {save.isError ? <ProblemError error={save.error} compact /> : null}
        <div className="flex justify-end">
          <Button onClick={clean} disabled={!ready || save.isPending || check.isPending}>
            {save.isPending || check.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />} Clean {formatCount(imp.rowCountEstimate ?? 0)} rows <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
        {!ready ? <p className="text-xs text-destructive">Pick the Mobile column: the rules work on the mobile number.</p> : null}
      </CardContent>
    </Card>
  );
}

function Cleaning({ imp }: { imp: ImportDto }) {
  const job = useJob(imp.jobId);
  const total = job.data?.total ?? imp.rowCountEstimate ?? 0;
  const processed = job.data?.processed ?? 0;
  return (
    <Card>
      <CardContent className="space-y-3 p-5">
        <p className="inline-flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" aria-hidden />Cleaning {formatCount(processed)} / {formatCount(total)} rows…</p>
        <Progress value={total ? Math.round((processed / total) * 100) : 0} aria-label="Cleaning progress" />
        {job.isError ? <ProblemError error={job.error} compact /> : null}
      </CardContent>
    </Card>
  );
}

/** The funnel in the owner's order, the rows behind each step, and the three ways out: two downloads and Import. */
function Result({ imp }: { imp: ImportDto }) {
  const apply = useApplyImport(imp.id);
  const [open, setOpen] = useState<string>("clean");
  const [busy, setBusy] = useState<string | null>(null);
  const read = imp.checkCounts?.["read"] ?? 0;
  const clean = sum(imp, CLEAN);
  const fresh = imp.checkCounts?.["insert"] ?? 0;
  const already = imp.checkCounts?.["existing"] ?? 0;
  const toCustomers = imp.checkCounts?.["update"] ?? 0;
  const replaces = imp.checkCounts?.["replacesOlder"] ?? 0;
  const steps = STEPS.map((s) => ({ ...s, count: s.info ? (imp.checkCounts?.[s.info] ?? 0) : sum(imp, s.outcomes) })).filter((s) => s.count > 0 || (!s.info && s.key !== "other"));
  const current = open === "clean" ? CLEAN : (STEPS.find((s) => s.key === open)?.outcomes ?? CLEAN);
  const download = async (group: "clean" | "removed") => {
    setBusy(group);
    try { toast.success(`Downloaded ${await downloadFile(importsApi.stagedCsvPath(imp.id, group), `${group === "clean" ? "clean" : "removed"}-${imp.id}.csv`)}`); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { setBusy(null); }
  };
  return (
    <Card>
      <CardContent className="space-y-5 p-5">
        <div className="space-y-1">
          <div className="flex items-baseline justify-between text-sm"><span>Pasted</span><span className="font-medium tabular-nums">{formatCount(read)}</span></div>
          {steps.map((s) => (
            <button key={s.key} type="button" disabled={!!s.info || s.count === 0} onClick={() => setOpen(s.key)}
              className={cn("flex w-full items-baseline justify-between rounded px-2 py-1 text-left text-sm hover:bg-accent/40 disabled:hover:bg-transparent", open === s.key && "bg-accent/60")}>
              <span className="text-muted-foreground">{s.info ? "↻" : "−"} {s.label}</span>
              <span className={cn("tabular-nums", s.info ? "text-muted-foreground" : s.count ? "text-destructive" : "text-muted-foreground")}>{s.info ? formatCount(s.count) : s.count ? `−${formatCount(s.count)}` : "0"}</span>
            </button>
          ))}
          <button type="button" onClick={() => setOpen("clean")} className={cn("flex w-full items-baseline justify-between rounded border-t px-2 pt-2 text-left", open === "clean" && "bg-accent/60")}>
            <span className="font-medium">Clean list</span>
            <span className="text-xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">{formatCount(clean)}</span>
          </button>
          <p className="px-2 text-xs text-muted-foreground">{formatCount(fresh)} new to the CRM · {formatCount(already)} already in the CRM as leads (in the list, not imported again){toCustomers ? ` · ${formatCount(toCustomers)} numbers go to customers` : ""}</p>
          {replaces ? <p className="px-2 text-xs text-amber-700 dark:text-amber-400">Import will delete {formatCount(replaces)} older {replaces === 1 ? "lead" : "leads"} whose email moves to the fresh number. Deleted leads keep their unsubscribe and history; they just no longer appear.</p> : null}
        </div>
        <StagedList importId={imp.id} outcomes={current} {...(open === "clean" ? { group: "clean" as const } : {})} rowLabel="Pasted row" active />
        {apply.isError ? <ProblemError error={apply.error} compact /> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => download("removed")} disabled={busy !== null}>{busy === "removed" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} Download removed rows</Button>
          <Button variant="outline" onClick={() => download("clean")} disabled={busy !== null}>{busy === "clean" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} Download clean list</Button>
          <Button onClick={() => apply.mutateAsync().then(() => toast.success("Import started")).catch((e: unknown) => toast.error(errorMessage(e)))} disabled={apply.isPending || (fresh === 0 && toCustomers === 0)}>
            {apply.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />} Import {formatCount(fresh)} new {fresh === 1 ? "lead" : "leads"}{replaces ? ` · delete ${formatCount(replaces)} older` : ""}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
