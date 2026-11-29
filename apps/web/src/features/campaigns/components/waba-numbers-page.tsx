"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MetaNoticesCard } from "./meta-notices-card";

const rating = (q: string | null) => q === "GREEN" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-300"
  : q === "YELLOW" ? "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300"
  : q === "RED" ? "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" : "bg-muted text-muted-foreground";

/** Every sending number, its BM from the WABA Details sheet, and its quality, status and BM limit live from Meta. */
export function WabaNumbersPage() {
  const qc = useQueryClient();
  const [bm, setBm] = useState<string | null>(null);
  const all = useQuery({ queryKey: ["waba-numbers"], queryFn: () => unwrap(api.GET("/v1/waba-numbers", {})), refetchInterval: 60_000 });
  const refresh = useMutation({
    mutationFn: () => unwrap(api.POST("/v1/waba-numbers/refresh", {})),
    onSuccess: () => { toast.success("Reading the sheet and asking Meta"); setTimeout(() => void qc.invalidateQueries({ queryKey: ["waba-numbers"] }), 10_000); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = all.data;
  const run = d?.lastRun;
  const rows = d ? d.data.filter((n) => !bm || (n.bm ?? "(no BM)") === bm) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="WABA numbers"
        description="Every sending number from the WABA Details sheet, with its BM. Quality, status and the BM's daily limit come live from Meta for each BM with a token in the sheet's BM Access tokens tab (others show the sheet's values). Checked every 30 minutes and before each plan."
        actions={<Button size="sm" variant="outline" onClick={() => refresh.mutate()} disabled={refresh.isPending}>{refresh.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <RefreshCw className="mr-2 size-4" />}Check Meta now</Button>}
      />
      {run ? (
        run.errors.length
          ? <div role="alert" className="space-y-1 text-sm text-destructive"><p className="flex items-center gap-1.5"><AlertCircle className="size-4" />Last check {formatRelative(run.checkedAt)} had problems:</p><ul className="ml-6 list-disc text-xs">{run.errors.map((e) => <li key={e}>{e}</li>)}</ul></div>
          : <p className="text-muted-foreground flex items-center gap-1.5 text-sm"><CheckCircle2 className="size-4 text-emerald-600" />Last checked {formatRelative(run.checkedAt)}: {formatCount(run.numbers)} numbers.</p>
      ) : d ? <p className="text-muted-foreground text-sm">Not checked yet. Press Check Meta now.</p> : null}
      <MetaNoticesCard />
      {all.isError ? <ProblemError error={all.error} /> : null}
      {all.isPending ? <Skeleton className="h-64 w-full" /> : null}
      {d ? (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <Table>
              <TableHeader>
                <TableRow><TableHead>BM</TableHead><TableHead className="text-right">Numbers</TableHead><TableHead className="text-right">Usable</TableHead><TableHead className="text-right">Green / Yellow / Red</TableHead><TableHead>BM limit</TableHead><TableHead className="text-right">Sends a day (75%)</TableHead><TableHead>Live from Meta</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {d.bms.map((b) => (
                  <TableRow key={b.bm} className={bm === b.bm ? "bg-muted/60" : "cursor-pointer"} onClick={() => setBm(bm === b.bm ? null : b.bm)}>
                    <TableCell><button type="button" className="font-medium underline-offset-2 hover:underline" onClick={() => setBm(bm === b.bm ? null : b.bm)}>{b.bm}</button></TableCell>
                    <TableCell className="text-right tabular-nums">{b.numbers}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.usable}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.green} / {b.yellow} / {b.red}</TableCell>
                    <TableCell>{b.bmLimit ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.dailyCap === null ? "no cap" : formatCount(b.dailyCap)}</TableCell>
                    <TableCell>{b.live ? <Badge variant="secondary">yes</Badge> : <span className="text-muted-foreground text-xs">no token: sheet values</span>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
      {d ? (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <p className="text-muted-foreground px-4 pt-3 text-xs">{bm ? `Numbers in ${bm}` : "All numbers"} · click a BM above to filter</p>
            <Table>
              <TableHeader>
                <TableRow><TableHead>Number</TableHead><TableHead>BM</TableHead><TableHead>Quality</TableHead><TableHead>Status</TableHead><TableHead>BM limit</TableHead><TableHead>Checked</TableHead><TableHead>Used by the planner</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((n) => (
                  <TableRow key={n.number} className={n.excludedReason ? "opacity-60" : undefined}>
                    <TableCell className="font-mono text-xs">{n.number}<span className="text-muted-foreground block font-sans">{n.channelName}</span></TableCell>
                    <TableCell>{n.bm ?? "—"}</TableCell>
                    <TableCell><Badge variant="secondary" className={rating(n.quality)}>{n.quality ?? "unknown"}</Badge>{n.qualitySource === "sheet" ? <span className="text-muted-foreground ml-1 text-xs">sheet</span> : null}</TableCell>
                    <TableCell className="text-xs">{n.status ?? "—"}</TableCell>
                    <TableCell className="text-xs">{n.bmLimit ?? "—"}</TableCell>
                    <TableCell className="text-xs" title={n.liveCheckedAt ? formatDateTime(n.liveCheckedAt) : undefined}>{n.liveCheckedAt ? formatRelative(n.liveCheckedAt) : "not from Meta"}{n.liveError ? <span className="text-destructive block">{n.liveError}</span> : null}</TableCell>
                    <TableCell className="text-xs">{n.excludedReason ? <span className="text-destructive">No: {n.excludedReason}</span> : "Yes"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
