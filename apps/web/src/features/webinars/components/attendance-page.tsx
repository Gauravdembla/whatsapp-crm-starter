"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, Video } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/problem";
import { formatRelative } from "@/lib/format/date";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { StatTile, formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Ok } from "@/lib/api/schema";

type Webinar = Ok<"/v1/zoom/webinars", "get">["data"][number];
type Group = Ok<"/v1/zoom/webinars/{id}", "get">["byLeadSource"][number];

const pct = (v: number | null) => (v === null ? "—" : `${v}%`);
const day = (d: string) => new Date(`${d}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });

/** Zoom attendance, imported on its own after each webinar from the team's Zoom Fetch sheet. */
export function AttendancePage() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["zoom", "webinars"], queryFn: () => unwrap(api.GET("/v1/zoom/webinars", { params: { query: { limit: 400 } } })), refetchInterval: 60_000 });
  const [chosen, setChosen] = useState<string | null>(null);
  const sync = useMutation({
    mutationFn: () => unwrap(api.POST("/v1/zoom/sync", {})),
    onSuccess: () => { toast.success("Checking the Zoom sheet for new webinars"); setTimeout(() => void qc.invalidateQueries({ queryKey: ["zoom"] }), 8000); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = list.data;
  const current = chosen ?? d?.data.find((w) => w.status === "synced")?.id ?? null;
  const run = d?.lastRun;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        description="Who registered, who attended and for how long, and who paid, per webinar. New webinars come in by themselves from the Zoom Fetch sheet within 15 minutes of the tab appearing; webinars already imported are not read again unless their tab changes."
        actions={<Button size="sm" variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending}>{sync.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <RefreshCw className="mr-2 size-4" />}Check now</Button>}
      />
      {run ? (
        run.ok
          ? <p className="text-muted-foreground flex items-center gap-1.5 text-sm"><CheckCircle2 className="size-4 text-emerald-600" />Last checked {formatRelative(run.checkedAt)}: {run.imported} imported, {run.unchanged} unchanged{run.left ? `, ${run.left} more next time` : ""}.</p>
          : <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive"><AlertCircle className="mt-0.5 size-4 shrink-0" /><span>The last check had problems {formatRelative(run.checkedAt)}: {run.errors.join(" · ")}. It tries again every 15 minutes.</span></p>
      ) : d ? <p className="text-muted-foreground text-sm">Not checked yet. The first check runs within 15 minutes, or press Check now.</p> : null}
      {list.isError ? <ProblemError error={list.error} /> : null}
      {list.isPending ? <Skeleton className="h-64 w-full" /> : null}
      {d && !d.data.length ? <EmptyState icon={Video} title="No webinars imported yet" description="They arrive from the Zoom Fetch sheet automatically." /> : null}
      {current ? <WebinarDetail id={current} /> : null}
      {d && d.data.length ? (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Webinar</TableHead><TableHead className="text-right">Registered</TableHead><TableHead className="text-right">Attended</TableHead>
                  <TableHead className="text-right">Show-up</TableHead><TableHead className="text-right">Avg minutes</TableHead><TableHead className="text-right">60+ min</TableHead>
                  <TableHead className="text-right">Paid</TableHead><TableHead className="text-right">In CRM</TableHead><TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.data.map((w) => <WebinarRow key={w.id} w={w} active={w.id === current} onPick={() => setChosen(w.id)} />)}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
      {d ? <p className="text-muted-foreground text-xs">Read from <Link href={`https://docs.google.com/spreadsheets/d/${d.spreadsheetId}`} className="underline" target="_blank">the Zoom Fetch sheet</Link>, tabs named like W-03/10/26-Sat-(85336395759). Other tabs are never read.</p> : null}
    </div>
  );
}

function WebinarRow({ w, active, onPick }: { w: Webinar; active: boolean; onPick: () => void }) {
  return (
    <TableRow className={active ? "bg-muted/60" : "cursor-pointer"} onClick={onPick}>
      <TableCell><button type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={onPick}>{day(w.webinarDate)}</button><span className="text-muted-foreground block text-xs">{w.topic ?? w.tabTitle}</span></TableCell>
      <TableCell className="text-right tabular-nums">{formatCount(w.registered)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatCount(w.present)}</TableCell>
      <TableCell className="text-right tabular-nums">{pct(w.showUpPercent)}</TableCell>
      <TableCell className="text-right tabular-nums">{w.avgMinutes ?? "—"}</TableCell>
      <TableCell className="text-right tabular-nums">{formatCount(w.watched60)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatCount(w.paid)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatCount(w.matched)}</TableCell>
      <TableCell>
        {w.status === "failed" ? <span className="text-destructive text-xs">{w.error}</span>
          : <Badge variant="secondary">{w.status === "empty" ? "no registrants" : "imported"}</Badge>}
      </TableCell>
    </TableRow>
  );
}

function WebinarDetail({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["zoom", "webinar", id], queryFn: () => unwrap(api.GET("/v1/zoom/webinars/{id}", { params: { path: { id } } })) });
  if (q.isPending) return <Skeleton className="h-48 w-full" />;
  if (q.isError) return <ProblemError error={q.error} />;
  const { webinar: w, byLeadSource, byCampaign } = q.data;
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">{day(w.webinarDate)} · {w.topic ?? w.tabTitle}</h2>
      <div className="grid gap-3 sm:grid-cols-5">
        <StatTile label="Registered" value={formatCount(w.registered)} />
        <StatTile label="Attended" value={formatCount(w.present)} hint={`${pct(w.showUpPercent)} showed up`} />
        <StatTile label="Average minutes" value={w.avgMinutes ?? "—"} hint={w.durationMinutes ? `of ${w.durationMinutes}` : undefined} />
        <StatTile label="Watched 60+ minutes" value={formatCount(w.watched60)} />
        <StatTile label="Paid" value={formatCount(w.paid)} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <GroupTable title="By data set (WABA-… = registered on WhatsApp through that number)" rows={byLeadSource} />
        <GroupTable title="By ad campaign (utm campaign)" rows={byCampaign} />
      </div>
    </div>
  );
}

function GroupTable({ title, rows }: { title: string; rows: Group[] }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">{title}</CardTitle></CardHeader>
      <CardContent className="max-h-96 overflow-auto p-0">
        <Table>
          <TableHeader>
            <TableRow><TableHead /><TableHead className="text-right">Reg.</TableHead><TableHead className="text-right">Came</TableHead><TableHead className="text-right">Show-up</TableHead><TableHead className="text-right">Avg min</TableHead><TableHead className="text-right">Paid</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.value}>
                <TableCell className="max-w-56 truncate text-xs" title={r.value}>{r.value}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(r.registered)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(r.present)}</TableCell>
                <TableCell className="text-right tabular-nums">{pct(r.showUpPercent)}</TableCell>
                <TableCell className="text-right tabular-nums">{r.avgMinutes ?? "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(r.paid)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
