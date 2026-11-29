"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";
import { errorMessage } from "@/lib/api/problem";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Added = { added: number; firstLabel: string | null; lastLabel: string | null; sheetRows: number; sheetError: string | null };

/**
 * A run that came up short (7 Oct 2026: 87,485 of 1,00,000): add whole batches after its last one, from the data
 * sets chosen here, written below the run in its sheet tab.
 */
export function AddPeople({ runId, lastLabel }: { runId: string; lastLabel: string | null }) {
  const qc = useQueryClient();
  const s = useQuery({ queryKey: ["batch-run", runId, "add-people"], queryFn: () => unwrap(api.GET("/v1/batch-runs/{id}/add-people", { params: { path: { id: runId } } })) });
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<Added | null>(null);
  useEffect(() => { if (s.data) setCounts(Object.fromEntries(s.data.sources.map((x) => [x.source, x.count]))); }, [s.data]);
  const add = useMutation({
    mutationFn: () => unwrap(api.POST("/v1/batch-runs/{id}/add-people", { params: { path: { id: runId } }, body: { quotas: Object.entries(counts).map(([source, count]) => ({ source, count })) } })),
    onSuccess: (r) => {
      setDone(r);
      if (r.sheetError) toast.error(r.sheetError); else toast.success(`${formatCount(r.added)} people added as ${r.firstLabel} to ${r.lastLabel}`);
      void qc.invalidateQueries({ queryKey: ["batch-run", runId] });
      void qc.invalidateQueries({ queryKey: queryKeys.batches.run(runId) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (s.isError) return <ProblemError error={s.error} title="Couldn't check whether this run is short" />;
  if (done) return <AddedCard done={done} />;
  const d = s.data;
  if (!d || d.count < d.batchSize || !d.sources.length) return null;
  const total = Object.values(counts).reduce((t, n) => t + n, 0);
  const newBatches = Math.ceil(total / d.batchSize);
  return (
    <Card>
      <CardContent className="space-y-3 py-4 text-sm">
        <p>
          <strong>{formatCount(d.reserved)}</strong> of {formatCount(d.requested)} were reserved: <strong className="text-amber-700 dark:text-amber-400">{formatCount(d.missing)} short</strong>.
          {" "}You can add people as new batches after {lastLabel ?? "the last batch"}, written below this run in its sheet tab. The run&apos;s rules still apply (rest days, no customers or suppressed numbers, odd names left out) and nobody already in this run is taken again.
        </p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {d.sources.map((x) => (
            <label key={x.source} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
              <span className="truncate">{x.label}</span>
              <Input type="number" min={0} step={100} value={counts[x.source] ?? 0} aria-label={`People from ${x.label}`} className="h-8 w-24 text-right tabular-nums"
                onChange={(e) => setCounts((c) => ({ ...c, [x.source]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }))} />
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground">{formatCount(total)} people · {newBatches} new batch{newBatches === 1 ? "" : "es"}</span>
          <Button size="sm" disabled={add.isPending || total < 1} onClick={() => setOpen(true)}>
            {add.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <UserPlus className="mr-2 size-4" />}
            {add.isPending ? "Adding… keep this page open" : `Add ${formatCount(total)} people`}
          </Button>
        </div>
      </CardContent>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Add {formatCount(total)} people to this run?</AlertDialogTitle>
            <AlertDialogDescription>
              They go into {newBatches} new batch{newBatches === 1 ? "" : "es"} after {lastLabel ?? "the last batch"}, and their rows are written below this run in its sheet tab.
              Nothing already in the run or the sheet changes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <AlertDialogAction onClick={() => add.mutate()}>Add them</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function AddedCard({ done }: { done: Added }) {
  return (
    <Card>
      <CardContent className="space-y-1 py-4 text-sm">
        <p className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="size-4" /><strong>{formatCount(done.added)} people added</strong> as {done.firstLabel} to {done.lastLabel}.
        </p>
        {done.sheetError
          ? <ProblemError error={new Error(done.sheetError)} title="Not written to the sheet" />
          : done.sheetRows ? <p className="text-muted-foreground">{formatCount(done.sheetRows)} rows written below this run in its sheet tab.</p> : null}
      </CardContent>
    </Card>
  );
}
