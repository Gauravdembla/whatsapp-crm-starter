"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, Send, ThumbsUp } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { StatTile, formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { YesWebhookCard } from "./yes-webhook-card";

const STATUS: Record<string, { label: string; className?: string }> = {
  missing: { label: "Missing from sheet", className: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300" },
  in_sheet: { label: "In sheet" },
  sent: { label: "Sent to webhook", className: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-300" },
  failed: { label: "Send failed", className: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" },
};

/**
 * Everyone who pressed a "Yes, I'll attend" button, checked every minute against Master Leads Data
 * under the webinar's tag. Report-only until the registration webhook is set up.
 */
export function YesCheckPage() {
  const qc = useQueryClient();
  const [tag, setTag] = useState<string | undefined>(undefined);
  const [all, setAll] = useState(false);
  const q = useQuery({
    queryKey: ["webinar-yes", tag ?? "", all],
    queryFn: () => unwrap(api.GET("/v1/webinar-yes", { params: { query: { ...(tag ? { tag } : {}), all: String(all) } } })),
    refetchInterval: 60_000,
  });
  const run = useMutation({
    mutationFn: () => unwrap(api.POST("/v1/webinar-yes/run", {})),
    onSuccess: () => { toast.success("Checked against the sheet"); void qc.invalidateQueries({ queryKey: ["webinar-yes"] }); },
    onError: (e) => { toast.error(errorMessage(e)); void qc.invalidateQueries({ queryKey: ["webinar-yes"] }); },
  });
  const sendOne = useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/v1/webinar-yes/send", { body: { ids: [id] } })),
    onSuccess: (r) => { (r.sent ? toast.success : toast.error)(r.sent ? "Sent to the webhook" : "The webhook did not accept it; the reason is on the row"); void qc.invalidateQueries({ queryKey: ["webinar-yes"] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = q.data;
  const current = d?.tags.find((t) => t.tag === d.tag);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Yes-press check"
        description={'Everyone who pressed "Yes, I\'ll attend" (or "Yes, I Will Attend!", "Yes, I\'ll be there"), checked every minute against Master Leads Data. A press counts for the tag in Current Webinar\'s WhatsApp row, which moves on 45 minutes after the webinar starts. Unsubscribed people who press yes count too.'}
        actions={
          <Button size="sm" onClick={() => run.mutate()} disabled={run.isPending}>
            {run.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <RefreshCw className="mr-2 size-4" />}Run now
          </Button>
        }
      />
      {d ? (
        <p className="text-muted-foreground text-sm">
          {d.mode === "report"
            ? "Report only: missing people are listed here and sent only when you press Send."
            : "Anyone still missing 5 minutes after pressing yes is sent to the registration webhook, once, until 40 minutes after the webinar starts (when WhatsApp registration closes)."}
          {d.lastRun?.delivery ? <span className="ml-2">Last check sent {d.lastRun.delivery.sent}{d.lastRun.delivery.failed ? `, ${d.lastRun.delivery.failed} failed` : ""}.</span> : null}
          {d.lastRun ? (
            d.lastRun.ok
              ? <span className="ml-2 inline-flex items-center gap-1"><CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden />Last checked {formatRelative(d.lastRun.at)}</span>
              : null
          ) : <span className="ml-2">Not checked yet.</span>}
        </p>
      ) : null}
      {d?.lastRun && !d.lastRun.ok ? (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>The last check failed {formatRelative(d.lastRun.at)}: {d.lastRun.error}. It tries again every minute.</span>
        </p>
      ) : null}
      {q.isError ? <ProblemError error={q.error} /> : null}
      {q.isPending ? <Skeleton className="h-40 w-full" /> : null}
      {d && !d.tags.length ? <EmptyState icon={ThumbsUp} title="No yes presses checked yet" description="The first check runs within a minute, or press Run now." /> : null}
      {d && d.tags.length ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Select value={d.tag ?? undefined} onValueChange={setTag}>
              <SelectTrigger className="w-80" aria-label="Webinar tag"><SelectValue /></SelectTrigger>
              <SelectContent>{d.tags.map((t) => <SelectItem key={t.tag} value={t.tag}>{t.tag}</SelectItem>)}</SelectContent>
            </Select>
            <label className="flex items-center gap-2 text-sm"><Switch checked={all} onCheckedChange={setAll} aria-label="Show people already in the sheet" />Show people already in the sheet</label>
          </div>
          {current ? (
            <div className="grid gap-3 sm:grid-cols-4">
              <StatTile label="Pressed yes" value={formatCount(current.pressed)} />
              <StatTile label="In the sheet" value={formatCount(current.inSheet)} />
              <StatTile label="Missing" value={formatCount(current.missing)} />
              <StatTile label="Sent / failed" value={`${formatCount(current.sent)} / ${formatCount(current.failed)}`} />
            </div>
          ) : null}
          <YesWebhookCard missing={current ? current.missing + current.failed : 0} />
          <Card>
            <CardContent className="p-0">
              {d.rows.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Mobile</TableHead><TableHead>Received on</TableHead><TableHead>Button</TableHead><TableHead>Pressed</TableHead><TableHead>Status</TableHead><TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.rows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{r.name ?? "—"}{r.unsubscribed ? <Badge variant="outline" className="ml-2">unsubscribed</Badge> : null}</TableCell>
                        <TableCell className="text-xs">{r.email ?? "—"}</TableCell>
                        <TableCell className="font-mono text-xs">{r.mobile}</TableCell>
                        <TableCell className="font-mono text-xs">{r.wabaNumber ?? "—"}</TableCell>
                        <TableCell className="text-xs">{r.button}</TableCell>
                        <TableCell className="whitespace-nowrap" title={formatDateTime(r.pressedAt)}>{formatDateTime(r.pressedAt)}</TableCell>
                        <TableCell>
                          <Badge variant="secondary" className={STATUS[r.status]?.className}>{STATUS[r.status]?.label ?? r.status}</Badge>
                          {r.lastError ? <span className="text-destructive block text-xs">{r.lastError}</span> : null}
                          {r.sentAt ? <span className="text-muted-foreground block text-xs">sent {formatDateTime(r.sentAt)}</span> : null}
                        </TableCell>
                        <TableCell>
                          {(r.status === "missing" || r.status === "failed") && d.webhookSet ? (
                            <Button size="sm" variant="outline" disabled={sendOne.isPending} onClick={() => sendOne.mutate(r.id)} aria-label={`Send ${r.name ?? r.mobile} to the webhook`}>
                              {sendOne.isPending && sendOne.variables === r.id ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}<span className="ml-1">Send</span>
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : <p className="text-muted-foreground p-4 text-sm">Everyone who pressed yes for this webinar is in the sheet.</p>}
            </CardContent>
          </Card>
          <p className="text-muted-foreground text-xs">Matched by mobile number in <Link href="https://docs.google.com/spreadsheets/d/YOUR_GOOGLE_SHEET_ID" className="underline" target="_blank">the scheduler sheet</Link>, tab Master Leads Data, columns Mobile Number and Webinar Tag.</p>
        </>
      ) : null}
    </div>
  );
}
