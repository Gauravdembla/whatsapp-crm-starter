"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { SheetImportDto, StagedGroup, StagedOutcome } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { downloadFile } from "@/lib/download";
import { cn } from "@/lib/utils";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { importsApi } from "@/features/imports/api";
import { useStagedRows } from "@/features/imports/hooks";

/** The outcomes staff decide on, in the order they read best. Several invalid codes share one tile. */
const GROUPS: { key: string; label: string; outcomes: StagedOutcome[]; tone?: string; help: string }[] = [
  { key: "insert", label: "New leads to add", outcomes: ["insert"], tone: "text-emerald-700 dark:text-emerald-400", help: "Not in the CRM yet. These are the rows Import writes." },
  { key: "update", label: "Existing, blanks filled", outcomes: ["update"], tone: "text-sky-700 dark:text-sky-400", help: "Already in the CRM; only empty details are filled in." },
  { key: "existing", label: "Already in CRM", outcomes: ["existing"], help: "Same phone or email as a lead already here. Left exactly as they are." },
  { key: "customer", label: "Customers", outcomes: ["customer"], help: "Already customers. Never changed." },
  { key: "suppressed", label: "Unsubscribed", outcomes: ["suppressed"], help: "On the suppression list, so not imported." },
  { key: "duplicate_in_sheet", label: "Duplicates in the sheet", outcomes: ["duplicate_in_sheet"], help: "The same phone or email appears earlier in this tab." },
  { key: "name_special_chars", label: "Names with special characters", outcomes: ["name_special_chars"], tone: "text-amber-700 dark:text-amber-400", help: "Anything other than letters, spaces and periods in the name, e.g. Jane2." },
  { key: "invalid", label: "Invalid rows", outcomes: ["invalid_phone", "invalid_email", "missing_identity", "invalid_whatsapp", "invalid_lifecycle", "invalid_value"], tone: "text-destructive", help: "No usable phone or email, or a value the field cannot hold." },
  { key: "conflict", label: "Conflicts", outcomes: ["conflict"], tone: "text-destructive", help: "The phone and the email belong to two different contacts. Fix these by hand." },
];

const count = (imp: SheetImportDto, outcomes: StagedOutcome[]) => outcomes.reduce((n, o) => n + (imp.checkCounts?.[o] ?? 0), 0);

/** What the check found, as tiles, with the rows behind each tile and a CSV of them. */
export function CheckResult({ imp }: { imp: SheetImportDto }) {
  const groups = GROUPS.filter((g) => count(imp, g.outcomes) > 0 || g.key === "insert");
  const [tab, setTab] = useState(groups[0]?.key ?? "insert");
  const read = imp.checkCounts?.["read"] ?? 0;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {formatCount(read)} rows read (sheet rows {imp.fromRow && imp.toRow ? `${formatCount(imp.fromRow)}–${formatCount(imp.toRow)}` : "—"}) · {formatCount(imp.checkCounts?.["phoneNormalised"] ?? 0)} phone numbers normalised for matching (the spelling in the sheet is kept).
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {groups.map((g) => (
          <button key={g.key} type="button" onClick={() => setTab(g.key)} className={cn("rounded-lg border p-3 text-left transition-colors hover:bg-accent/40", tab === g.key && "border-primary bg-primary/5")} title={g.help}>
            <p className="text-xs text-muted-foreground">{g.label}</p>
            <p className={cn("text-2xl font-semibold tabular-nums", g.tone)}>{formatCount(count(imp, g.outcomes))}</p>
          </button>
        ))}
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="hidden">{groups.map((g) => <TabsTrigger key={g.key} value={g.key}>{g.label}</TabsTrigger>)}</TabsList>
        {groups.map((g) => (
          <TabsContent key={g.key} value={g.key}>
            <p className="mb-2 text-sm text-muted-foreground">{g.help}</p>
            <StagedList importId={imp.id} outcomes={g.outcomes} active={tab === g.key} />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

/** The pasted value of the first column whose header matches, since a removed row has no cleaned value. */
const rawOf = (raw: Record<string, string>, header: RegExp): string => Object.entries(raw).find(([k, v]) => header.test(k) && v)?.[1] ?? "—";

/** Rows behind one outcome (or several, filtered here), or a whole group filtered by the server. */
export function StagedList({ importId, outcomes, group, rowLabel = "Sheet row", active }: { importId: string; outcomes: StagedOutcome[]; group?: StagedGroup; rowLabel?: string; active: boolean }) {
  const single = group ?? (outcomes.length === 1 ? outcomes[0] : undefined);
  const rows = useStagedRows(importId, single, active);
  const [downloading, setDownloading] = useState(false);
  const data = (rows.data?.pages.flatMap((p) => p.data) ?? []).filter((r) => group || outcomes.includes(r.outcome));
  const download = async () => {
    setDownloading(true);
    try { toast.success(`Downloaded ${await downloadFile(importsApi.stagedCsvPath(importId, single), `import-${importId}-${single ?? "all"}.csv`)}`); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { setDownloading(false); }
  };
  if (rows.isError) return <ProblemError error={rows.error} compact />;
  return (
    <div className="space-y-2">
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-24">{rowLabel}</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Note</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.isPending ? <TableRow><TableCell colSpan={5} className="text-muted-foreground"><Loader2 className="mr-2 inline size-4 animate-spin" aria-hidden />Loading…</TableCell></TableRow> : null}
            {rows.data && !data.length ? <TableRow><TableCell colSpan={5} className="text-muted-foreground">No rows.</TableCell></TableRow> : null}
            {data.map((r) => (
              <TableRow key={r.rowNumber}>
                <TableCell className="tabular-nums">{r.sheetRow ?? r.rowNumber}</TableCell>
                <TableCell>{r.name ?? <span className="text-muted-foreground">{rawOf(r.raw, /name/i)}</span>}</TableCell>
                <TableCell className="font-mono text-xs">{r.phone ?? rawOf(r.raw, /mobile|phone|whatsapp/i)}</TableCell>
                <TableCell className="text-xs">{r.email ?? (r.phone ? <span className="text-muted-foreground">—</span> : (r.raw["Email"] ?? "—"))}</TableCell>
                <TableCell className="max-w-md text-xs text-muted-foreground">{r.reason}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="flex items-center gap-2">
        {rows.hasNextPage ? <Button variant="outline" size="sm" onClick={() => void rows.fetchNextPage()} disabled={rows.isFetchingNextPage}>Load more</Button> : null}
        <Button variant="ghost" size="sm" onClick={download} disabled={downloading}>{downloading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} Download CSV</Button>
      </div>
    </div>
  );
}
