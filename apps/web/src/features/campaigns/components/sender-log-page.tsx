"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Radio } from "lucide-react";
import { api, unwrap } from "@/lib/api/client";
import { APP_TIMEZONE, formatDateTime, formatTime } from "@/lib/format/date";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const istDay = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString("en-CA", { timeZone: APP_TIMEZONE });
const showDay = (d: string) => new Date(`${d}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: APP_TIMEZONE });

const RATING_CLASS: Record<string, string> = {
  GREEN: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-300",
  YELLOW: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
  RED: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
};
function Rating({ value, at }: { value: string | null; at?: string | null }) {
  if (!value) return <span className="text-muted-foreground text-xs">not captured</span>;
  const key = value.trim().toUpperCase().split(/\s+/)[0] ?? "";
  return <Badge variant="secondary" className={RATING_CLASS[key]} title={at ? `captured ${formatDateTime(at)}` : undefined}>{value}</Badge>;
}

/** Which WABA number sent each batch, per campaign day, with its quality rating when the batch went out. */
export function SenderLogPage() {
  const [from, setFrom] = useState(() => istDay(6));
  const [to, setTo] = useState(() => istDay(0));
  const q = useQuery({
    queryKey: ["sender-log", from, to],
    queryFn: () => unwrap(api.GET("/v1/sender-log", { params: { query: { from, to } } })),
    enabled: Boolean(from && to),
  });
  const data = q.data;
  const days = useMemo(() => {
    const by = new Map<string, NonNullable<typeof data>["rows"]>();
    for (const r of data?.rows ?? []) by.set(r.campaignDate, [...(by.get(r.campaignDate) ?? []), r]);
    return [...by.entries()];
  }, [data]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sender log"
        description="The WABA numbers used for each day's batches, and their quality rating when the batch went out. Filled by Sync on the WABA senders row in Settings → Integrations; sync right after triggering the campaigns so the rating is the one at sending time."
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="sl-from">From</Label>
          <Input id="sl-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-44" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="sl-to">To</Label>
          <Input id="sl-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-44" />
        </div>
        <p className="text-muted-foreground pb-2 text-xs">Days in India time. Up to 92 days at a time.</p>
      </div>
      {q.isError ? <ProblemError error={q.error} /> : null}
      {q.isPending ? <Skeleton className="h-40 w-full" /> : null}
      {q.data && !days.length ? (
        <EmptyState icon={Radio} title="No senders recorded for these days" description="Press Sync on the WABA senders row in Settings → Integrations after triggering a campaign." />
      ) : null}
      {days.map(([day, rows]) => (
        <Card key={day}>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">{showDay(day)}</CardTitle>
            <span className="text-muted-foreground text-xs">
              {formatCount(rows.length)} {rows.length === 1 ? "batch" : "batches"} on {formatCount(new Set(rows.map((r) => r.wabaNumber)).size)} WABA numbers
            </span>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead>WABA number</TableHead>
                  <TableHead className="text-right" title="All messages this WABA number sent that day, across its batches, from WhatsApp delivery data">Number that day</TableHead>
                  <TableHead>Rating at send</TableHead>
                  <TableHead>Limit at send</TableHead>
                  <TableHead>CRM rating then</TableHead>
                  <TableHead>Template</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">{r.campaignAt ? formatTime(r.campaignAt) : "—"}</TableCell>
                    <TableCell className="max-w-[16rem] truncate" title={r.campaignName ?? undefined}>{r.batchId}</TableCell>
                    <TableCell>
                      <span className="font-mono text-xs">{r.wabaNumber}</span>
                      {r.connectionId ? <Link href={`/connections/${r.connectionId}`} className="text-muted-foreground block text-xs underline">{r.connectionName}</Link> : <span className="text-muted-foreground block text-xs">not a CRM sender</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums whitespace-nowrap">
                      {formatCount(r.numberMessages)} sent
                      {r.numberMessages ? (
                        <span className="text-muted-foreground block text-xs">
                          {Math.round((r.numberDelivered / r.numberMessages) * 100)}% delivered · {Math.round((r.numberRead / r.numberMessages) * 100)}% read{r.numberFailed ? ` · ${formatCount(r.numberFailed)} failed` : ""}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell><Rating value={r.qualityRating} at={r.qualityCapturedAt} /></TableCell>
                    <TableCell className="text-xs">{r.messagingLimit ?? <span className="text-muted-foreground">not captured</span>}</TableCell>
                    <TableCell><Rating value={r.crmQualityRating} at={r.qualityCapturedAt} /></TableCell>
                    <TableCell className="max-w-[14rem] truncate font-mono text-xs" title={r.templateName ?? undefined}>{r.templateName ?? "—"}</TableCell>
                    <TableCell className="text-xs">{r.campaignStatus ?? "—"}</TableCell>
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
