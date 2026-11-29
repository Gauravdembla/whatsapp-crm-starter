"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eraser, KeyRound, Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/problem";
import { useHasRole } from "@/components/auth/require-role";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

type ClearResult = { batches: number; deleted: number; runs: string[]; error: string | null };

/** the owner (15 Oct 2026): tmc must never hold a batch twice, and campaigns older than a couple of days leave its dashboard by themselves. */
export function TmcDeleteCard() {
  const qc = useQueryClient();
  const isAdmin = useHasRole(["admin"]);
  const q = useQuery({ queryKey: ["tmc", "settings"], queryFn: () => unwrap(api.GET("/v1/tmc/settings")) });
  const [deleteUrl, setDeleteUrl] = useState("");
  const [days, setDays] = useState("2");
  const [key, setKey] = useState("");
  const [preview, setPreview] = useState<ClearResult | null>(null);
  useEffect(() => { if (q.data) { setDeleteUrl(q.data.deleteUrl); setDays(String(q.data.clearAfterDays)); } }, [q.data]);
  const save = useMutation({
    mutationFn: (body: { deleteEnabled?: boolean; deleteUrl?: string; clearAfterDays?: number; deleteKey?: string }) => unwrap(api.PUT("/v1/tmc/settings", { body })),
    onSuccess: (s, body) => {
      qc.setQueryData(["tmc", "settings"], s); setKey("");
      toast.success(body.deleteKey ? "The delete key is saved. It is never shown again." : s.deleteEnabled ? "Each upload now clears the batch's old rows on tmc first, and old campaigns are removed every night." : "Deleting from tmc is off: uploads only add rows and nothing is removed.");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const clear = useMutation({
    mutationFn: (dryRun: boolean) => unwrap(api.POST("/v1/tmc/clear-old", { body: { dryRun } })),
    onSuccess: (r, dryRun) => {
      if (dryRun) { setPreview(r); return; }
      setPreview(null);
      if (r.error) toast.error(`tmc did not clear: ${r.error}`); else toast.success(`Removed ${formatCount(r.deleted)} rows of ${r.batches} ${r.batches === 1 ? "batch" : "batches"} from tmc.`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.isError) return <ProblemError error={q.error} title="The tmc settings couldn't be loaded" />;
  const s = q.data;
  const daysNum = Number(days);
  const daysOk = Number.isInteger(daysNum) && daysNum >= 1 && daysNum <= 60;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2"><Eraser className="size-5 text-rose-700 dark:text-rose-400" aria-hidden /><CardTitle>tmc: replace and clear</CardTitle></div>
            <CardDescription>
              With this on, uploading a batch first removes that batch id&apos;s rows from tmc, so a batch sent twice is never there twice. Every night at 01:40 the batches of runs older than {s.clearAfterDays} {s.clearAfterDays === 1 ? "day" : "days"} are removed, so tmc&apos;s dashboard shows only current campaigns.
              Needs tmc&apos;s delete key (the CAMPAIGN_DATA_DELETE_KEY on the tmc server); it is stored encrypted and never shown.
            </CardDescription>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={s.deleteEnabled} disabled={!isAdmin || save.isPending || (!s.hasDeleteKey && !s.deleteEnabled)} onCheckedChange={(on) => save.mutate({ deleteEnabled: on })} aria-label="Deleting from tmc on or off" />
            {s.deleteEnabled ? "Deleting: on" : "Deleting: off"}
          </label>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!s.hasDeleteKey ? <p className="text-amber-700 dark:text-amber-400">No delete key is saved yet, so deleting can&apos;t be switched on. Paste the key tmc was given and press Save key.</p> : null}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-80 flex-1 space-y-1.5"><Label htmlFor="tmc-delete-key">Delete key {s.hasDeleteKey ? <span className="text-muted-foreground">(one is saved; paste a new one to replace it)</span> : null}</Label><Input id="tmc-delete-key" type="password" autoComplete="off" value={key} disabled={!isAdmin} placeholder={s.hasDeleteKey ? "••••••••" : "Paste tmc's delete key"} onChange={(e) => setKey(e.target.value)} /></div>
          <Button size="sm" variant="outline" disabled={!isAdmin || key.trim().length < 8 || save.isPending} onClick={() => save.mutate({ deleteKey: key.trim() })}>{save.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <KeyRound className="mr-2 size-4" />}Save key</Button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-80 flex-1 space-y-1.5"><Label htmlFor="tmc-delete-url">Delete endpoint</Label><Input id="tmc-delete-url" value={deleteUrl} disabled={!isAdmin} onChange={(e) => setDeleteUrl(e.target.value)} /></div>
          <div className="w-36 space-y-1.5"><Label htmlFor="tmc-clear-days">Clear after (days)</Label><Input id="tmc-clear-days" type="number" min={1} max={60} value={days} disabled={!isAdmin} onChange={(e) => setDays(e.target.value)} /></div>
          <Button size="sm" variant="outline" disabled={!isAdmin || !daysOk || (deleteUrl === s.deleteUrl && daysNum === s.clearAfterDays) || save.isPending} onClick={() => save.mutate({ deleteUrl, clearAfterDays: daysNum })}>{save.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}Save</Button>
        </div>
        {isAdmin ? (
          <div className="space-y-2 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>Clear old campaigns from tmc now, without waiting for the night.</span>
              <Button size="sm" variant="outline" disabled={clear.isPending} onClick={() => clear.mutate(true)}>{clear.isPending && !preview ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}Check what would be cleared</Button>
            </div>
            {preview ? (
              preview.batches === 0 ? <p className="text-muted-foreground">Nothing older than {s.clearAfterDays} {s.clearAfterDays === 1 ? "day" : "days"} is left on tmc.</p> : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p>{preview.batches} {preview.batches === 1 ? "batch" : "batches"} from {preview.runs.length === 1 ? "run" : "runs"} {preview.runs.join(", ")} would be removed from tmc.</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>Cancel</Button>
                    <Button size="sm" variant="destructive" disabled={clear.isPending || !s.deleteEnabled} title={s.deleteEnabled ? undefined : "Switch deleting on first"} onClick={() => clear.mutate(false)}>{clear.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Eraser className="mr-2 size-4" />}Remove now</Button>
                  </div>
                </div>
              )
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
