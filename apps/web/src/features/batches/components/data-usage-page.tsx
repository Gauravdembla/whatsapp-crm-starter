"use client";

import Link from "next/link";
import { useState } from "react";
import { Download, Layers, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { APP_TIMEZONE } from "@/lib/format/date";
import { batchesApi } from "@/features/batches/api";
import { useDataUsage } from "@/features/batches/hooks";
import { downloadBlob } from "@/features/campaigns/api";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { StatTile, formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const istDay = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString("en-CA", { timeZone: APP_TIMEZONE });
const showDay = (d: string) => new Date(`${d}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", weekday: "short", timeZone: APP_TIMEZONE });

/** The log the owner asked for: per day, which data sets the runs took people from and how many. */
export function DataUsagePage() {
  const [from, setFrom] = useState(() => istDay(29));
  const [to, setTo] = useState(() => istDay(0));
  const q = useDataUsage(from, to);
  const [downloading, setDownloading] = useState(false);
  const download = () => {
    setDownloading(true);
    batchesApi.dataUsageCsv(from, to).then((r) => downloadBlob(r.blob, r.filename)).catch((e: unknown) => toast.error(errorMessage(e))).finally(() => setDownloading(false));
  };
  const d = q.data;
  const daysWithRuns = d?.days.length ?? 0;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Data usage"
        description="For every day, how many people each data set gave to the runs made that day. Counted from the people actually reserved, so it stays true even if a data set is renamed later."
        actions={<Button variant="outline" size="sm" onClick={download} disabled={downloading || !d}>{downloading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} Download CSV</Button>}
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="du-from">From</Label>
          <Input id="du-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-44" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="du-to">To</Label>
          <Input id="du-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-44" />
        </div>
        <p className="text-muted-foreground pb-2 text-xs">Days in India time. Up to 92 days at a time.</p>
      </div>
      {q.isError ? <ProblemError error={q.error} /> : null}
      {q.isPending ? <Skeleton className="h-40 w-full" /> : null}
      {d ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <StatTile label="People reserved" value={formatCount(d.total)} />
          <StatTile label="Days with runs" value={formatCount(daysWithRuns)} />
          <StatTile label="Runs" value={formatCount(d.days.reduce((n, x) => n + x.runs.length, 0))} />
        </div>
      ) : null}
      {d && d.days.length === 0 ? <EmptyState icon={Layers} title="No runs in these days" description="Pick other dates, or make a run from Batches." /> : null}
      {d?.days.map((day) => (
        <Card key={day.day}>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">{showDay(day.day)}</CardTitle>
            <span className="text-muted-foreground text-xs">
              {formatCount(day.total)} people ·{" "}
              {day.runs.map((r, i) => (
                <span key={r.runId}>{i ? ", " : ""}<Link href={`/batches/${r.runId}`} className="underline">{r.runLabel ?? "run"}</Link> ({formatCount(r.people)})</span>
              ))}
            </span>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data set</TableHead>
                  <TableHead className="text-right">People</TableHead>
                  <TableHead className="text-right">Share</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {day.rows.map((r) => (
                  <TableRow key={r.leadSource}>
                    <TableCell className="font-medium">{r.leadSource}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(r.people)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{day.total ? `${Math.round((r.people / day.total) * 100)}%` : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
