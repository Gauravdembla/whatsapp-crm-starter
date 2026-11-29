"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { FileUp, Loader2, Sparkles } from "lucide-react";
import type { ImportDto } from "@/lib/api/dto";
import { formatDateTime } from "@/lib/format/date";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { StatusBadge } from "@/components/status-badge";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCleanerRuns, usePasteImport } from "@/features/imports/hooks";
import { IMPORT_JOB_STATUS } from "@/features/imports/status";
import { cleanerStatusLabel } from "../status";

/** Rows and columns in the pasted text, counted in the browser so the person sees what they pasted before sending it. */
function describe(text: string): { rows: number; columns: string[] } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!lines.length) return { rows: 0, columns: [] };
  const first = lines[0]!;
  const cols = first.includes("\t") ? first.split("\t") : first.split(",");
  return { rows: lines.length - 1, columns: cols.map((c) => c.trim()).filter(Boolean) };
}

/** Paste a raw list, give it a lead source, and have it cleaned the way the Data Cleaner sheet did. */
export function PastePage() {
  const router = useRouter();
  const paste = usePasteImport();
  const runs = useCleanerRuns();
  const [text, setText] = useState("");
  const [leadSource, setLeadSource] = useState("");
  const [name, setName] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const info = useMemo(() => describe(text.slice(0, 200_000)), [text]);
  const totalRows = useMemo(() => (text ? text.split(/\r?\n/).filter((l) => l.trim() !== "").length - 1 : 0), [text]);
  const rows = useMemo(() => runs.data?.pages.flatMap((p) => p.data) ?? [], [runs.data]);

  const submit = async () => {
    try {
      const imp = await paste.mutateAsync({ text, ...(leadSource.trim() ? { leadSource: leadSource.trim() } : {}), ...(name.trim() ? { name: name.trim() } : {}) });
      router.push(`/data-cleaner/${imp.id}`);
    } catch {
      /* ProblemError */
    }
  };

  const columns = useMemo<ColumnDef<ImportDto, unknown>[]>(
    () => [
      { id: "name", header: "List", enableHiding: false, cell: ({ row }) => <Link href={`/data-cleaner/${row.original.id}`} className="font-medium hover:underline">{row.original.originalFilename ?? "Pasted list"}</Link> },
      { id: "rows", header: "Rows", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.rowCountEstimate ?? 0)}</span> },
      { id: "clean", header: "Clean", cell: ({ row }) => { const c = row.original.checkCounts; return c ? <span className="tabular-nums">{formatCount((c["insert"] ?? 0) + (c["update"] ?? 0) + (c["existing"] ?? 0))}</span> : "—"; } },
      { id: "status", header: "Status", cell: ({ row }) => <StatusBadge status={IMPORT_JOB_STATUS[row.original.status]} kind="job" label={cleanerStatusLabel(row.original.status)} /> },
      { id: "when", header: "Pasted", cell: ({ row }) => formatDateTime(row.original.createdAt) },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Data Cleaner" description="Paste a raw list (Name, Email, Mobile) straight from Google Sheets or Excel. The CRM applies the Data Cleaner sheet's rules in seconds and shows what it removed and why. Nothing is added to the CRM until you press Import." />
      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="dc-text">Paste the rows, header row included</Label>
              <Button variant="ghost" size="sm" onClick={() => file.current?.click()}><FileUp className="size-4" aria-hidden /> Or open a CSV file</Button>
              <input ref={file} type="file" accept=".csv,.tsv,.txt,text/csv" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await f.text()); if (!name) setName(f.name.replace(/\.[^.]+$/, "")); } }} />
            </div>
            <Textarea id="dc-text" value={text} onChange={(e) => setText(e.target.value)} placeholder={"Name\tEmail\tMobile\nRavi Kumar\travi@example.com\t98765 43210"} className="h-56 font-mono text-xs" spellCheck={false} />
            {info.columns.length ? <p className="text-xs text-muted-foreground">{formatCount(totalRows)} rows · columns: {info.columns.join(", ")}</p> : null}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="dc-source">Lead Source for every row</Label>
              <Input id="dc-source" value={leadSource} onChange={(e) => setLeadSource(e.target.value)} placeholder="e.g. ASUD-DB" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dc-name">Name of this list <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Input id="dc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. ASUD March leads" />
            </div>
          </div>
          {paste.isError ? <ProblemError error={paste.error} compact /> : null}
          <div className="flex justify-end">
            <Button onClick={submit} disabled={paste.isPending || totalRows < 1}>
              {paste.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />} Continue
            </Button>
          </div>
        </CardContent>
      </Card>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">Earlier lists</h2>
        <DataTable columns={columns} data={rows} isLoading={runs.isPending} error={runs.error} onRetry={() => void runs.refetch()} pageInfo={runs.data?.pages.at(-1)?.pageInfo} onNext={() => void runs.fetchNextPage()} getRowId={(r) => r.id} emptyTitle="No lists cleaned yet" />
      </section>
    </div>
  );
}
