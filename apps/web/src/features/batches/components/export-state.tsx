import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { RunDto } from "@/features/batches/types";

type ExportState = RunDto["exportState"];

const LABEL: Record<ExportState, string> = {
  none: "No Sheet",
  waiting: "Sheet after reserving",
  queued: "Sheet queued",
  exporting: "Writing Sheet…",
  exported: "Sheet written",
  failed: "Sheet failed",
  not_exported: "Sheet not written",
};
const TONE: Partial<Record<ExportState, string>> = {
  queued: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  exporting: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  exported: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  failed: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  not_exported: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
};

export const exportPending = (s: ExportState) => s === "queued" || s === "exporting";
/** Writing again would append a second copy, so only runs whose Sheet is missing offer it. */
export const canExportToSheet = (run: Pick<RunDto, "status" | "exportState">) =>
  (run.status === "ready" || run.status === "exporting") && (run.exportState === "none" || run.exportState === "failed" || run.exportState === "not_exported");

export function ExportStateBadge({ state }: { state: ExportState }) {
  if (state === "none") return <span className="text-muted-foreground">—</span>;
  return <Badge variant="outline" className={cn("border-transparent font-medium", TONE[state])}>{LABEL[state]}</Badge>;
}

/**
 * What staff call a run: the webinar's date and time typed on New run ("28-09-2026 - 11 AM"), else
 * the date on the batch names, else the day it was created. A tab set only by the export (the
 * creation date) is not a name.
 */
export const runName = (run: Pick<RunDto, "sheetTab" | "labelSuffix" | "runLabel" | "id">): string =>
  (run.sheetTab && run.sheetTab !== run.runLabel ? run.sheetTab : null) ?? run.labelSuffix ?? run.runLabel ?? run.id.slice(0, 8);
