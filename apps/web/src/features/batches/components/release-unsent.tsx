"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/problem";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/** A run's messages go out the morning after it is made; before that everyone looks "not sent". Mirrors the API. */
export const RELEASE_AFTER_HOURS = 20;
export const sendingOver = (createdAt: string | Date) => Date.now() - new Date(createdAt).getTime() > RELEASE_AFTER_HOURS * 3_600_000;

/**
 * People this run picked but never sent (e.g. its numbers ran out of balance). Releasing removes the run's send
 * record from them so they can be messaged again; the next plan offers them first.
 */
export function ReleaseUnsent({ runId }: { runId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const counts = useQuery({ queryKey: ["batch-run", runId, "unsent"], queryFn: () => unwrap(api.GET("/v1/batch-runs/{id}/unsent", { params: { path: { id: runId } } })) });
  const release = useMutation({
    mutationFn: () => unwrap(api.POST("/v1/batch-runs/{id}/release-unsent", { params: { path: { id: runId } } })),
    onSuccess: (r) => {
      qc.setQueryData(["batch-run", runId, "unsent"], r);
      toast.success(`${formatCount(r.released)} people released. The next plan puts them first.`);
      void qc.invalidateQueries({ queryKey: ["batch-run", runId] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (counts.isError) return <ProblemError error={counts.error} />;
  const c = counts.data;
  if (!c || (c.notSent === 0 && c.released === 0)) return null;
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-3 py-4 text-sm">
        <span className="flex-1">
          <strong>{formatCount(c.sent)}</strong> of {formatCount(c.members)} got their message.
          {c.notSent ? <> <strong className="text-amber-700 dark:text-amber-400">{formatCount(c.notSent)} were never sent</strong> (in {c.batchesWithNotSent} batches) and are resting as if they had been.</> : null}
          {c.released ? <> <strong className="text-emerald-700 dark:text-emerald-400">{formatCount(c.released)} were never sent and have been released</strong>: they can be messaged again and the next Plan a run puts them first.</> : null}
          {release.isPending ? <span className="block text-muted-foreground">Releasing… this takes about a minute. Keep this page open.</span> : null}
        </span>
        {c.notSent ? (
          <Button size="sm" variant="outline" disabled={release.isPending} onClick={() => setOpen(true)}>
            {release.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Undo2 className="mr-2 size-4" />}{release.isPending ? "Releasing…" : "Release people who were not sent"}
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled className="border-emerald-600 text-emerald-700 opacity-100 disabled:opacity-100 dark:text-emerald-400">
            <CheckCircle2 className="mr-2 size-4" />Released {formatCount(c.released)}
          </Button>
        )}
      </CardContent>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Release {formatCount(c.notSent)} people?</AlertDialogTitle>
            <AlertDialogDescription>
              They were picked for this run but no message reached them. Their send record for this run is removed and their earlier last-sent date comes back,
              so they can be messaged again; the next Plan a run puts them first. The {formatCount(c.sent)} who got the message keep it. Nobody is deleted and no sheet is changed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <AlertDialogAction onClick={() => release.mutate()}>Release them</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
