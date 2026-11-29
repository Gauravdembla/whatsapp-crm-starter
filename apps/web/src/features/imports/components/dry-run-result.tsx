"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { MappingResult } from "@/lib/api/dto";
import { formatCount } from "@/components/stat-tile";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/** Validation of the first rows (up to 1,000) against the saved mapping: counts plus the first errors. */
export function DryRunResult({ result, rowCountEstimate }: { result: MappingResult; rowCountEstimate: number | null }) {
  const errRate = result.checked ? result.invalid.length / result.checked : 0;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Rows checked" value={formatCount(result.checked)} hint={rowCountEstimate ? `of ≈ ${formatCount(rowCountEstimate)} in the file` : undefined} />
        <Stat label="Valid" value={formatCount(result.valid)} tone="ok" />
        <Stat label="Invalid" value={formatCount(result.invalid.length)} tone={result.invalid.length ? "warn" : undefined} hint={result.checked ? `${(errRate * 100).toFixed(1)}%` : undefined} />
      </div>
      {result.invalid.length ? (
        <div className="rounded-lg border">
          <div className="flex items-center gap-2 border-b px-3 py-2 text-sm">
            <AlertTriangle className="size-4 text-amber-700 dark:text-amber-400" aria-hidden />
            First {Math.min(result.invalid.length, 50)} errors — invalid rows are skipped and listed in errors.csv after the run.
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-20">Row</TableHead>
                <TableHead>Message</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.invalid.slice(0, 50).map((e, i) => (
                <TableRow key={i}>
                  <TableCell className="tabular-nums">{e.row}</TableCell>
                  <TableCell>{e.message}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="inline-flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="size-4" aria-hidden /> Every checked row is valid.
        </p>
      )}
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "ok" | "warn" }) {
  const color = tone === "ok" ? "text-emerald-700 dark:text-emerald-400" : tone === "warn" ? "text-amber-700 dark:text-amber-400" : "";
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-2xl font-semibold tabular-nums ${color}`}>{value}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
