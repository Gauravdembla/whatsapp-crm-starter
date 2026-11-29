"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Search, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/problem";
import { useJob } from "@/features/jobs/hooks";
import { firstLine } from "@/features/jobs/labels";
import { formatCount } from "@/components/stat-tile";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface Result {
  rows: number; invalid: number; phones: number; alreadyInCrm: number; toCreate: number; created: number; suppressed: number;
  usage: { written: number; matched: number } | null;
}

/** Pick a tab, see what it would add, then add the people the CRM does not have yet. */
export function AddMissingPeopleDialog({ source, open, onOpenChange }: { source: { id: string; label: string }; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState("");
  const [jobId, setJobId] = useState<string | null>(null);
  const [check, setCheck] = useState<Result | null>(null);
  const [added, setAdded] = useState<Result | null>(null);
  const [dryRun, setDryRun] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);

  const tabs = useQuery({
    queryKey: ["sheet-sync", "tabs", source.id],
    queryFn: () => unwrap(api.GET("/v1/sheet-sync/sources/{id}/tabs", { params: { path: { id: source.id } } })),
    enabled: open,
  });
  const job = useJob(jobId);
  const start = useMutation({
    mutationFn: (dry: boolean) => unwrap(api.POST("/v1/sheet-sync/sources/{id}/missing-contacts", { params: { path: { id: source.id } }, body: { tab, dryRun: dry } })),
    onMutate: (dry) => { setDryRun(dry); setFailure(null); if (dry) { setCheck(null); setAdded(null); } },
    onSuccess: (r) => setJobId(r.jobId),
    onError: (e) => toast.error(errorMessage(e)),
  });

  useEffect(() => {
    if (!job.data || job.data.status === "queued" || job.data.status === "running") return;
    const result = job.data.result as unknown as Result | null;
    if (job.data.status === "succeeded" && result) {
      if (dryRun) setCheck(result);
      else {
        setAdded(result);
        toast.success(`Added ${formatCount(result.created)} people from ${tab}`);
        void qc.invalidateQueries({ queryKey: ["contacts"] });
        void qc.invalidateQueries({ queryKey: ["sheet-sync"] });
      }
    } else {
      setFailure(job.data.status === "cancelled" ? "The job was cancelled." : (firstLine(job.data.error) ?? "The job failed."));
    }
    setJobId(null);
  }, [job.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const busy = start.isPending || jobId !== null;
  const reset = (o: boolean) => { if (!o) { setTab(""); setCheck(null); setAdded(null); setFailure(null); } onOpenChange(o); };
  const dated = tabs.data?.tabs.find((t) => t.name === tab)?.dated ?? false;

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add missing people from {source.label}</DialogTitle>
          <DialogDescription>
            Choose a tab. The CRM first counts who in it is not in the CRM yet; nothing is added until you confirm.
            People already in the CRM are left exactly as they are.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="missing-tab">Tab</Label>
            {tabs.isPending ? (
              <p className="text-muted-foreground flex h-8 items-center gap-2 rounded-lg border px-2.5 text-sm">
                <Loader2 className="size-4 animate-spin" aria-hidden />Loading the tabs from Google Sheets… a big sheet takes up to 30 seconds.
              </p>
            ) : null}
            {tabs.isError ? <ProblemError error={tabs.error} title="Couldn't read the tabs of this sheet" compact /> : null}
            {tabs.data ? (
              <Select value={tab} onValueChange={(v) => { setTab(v); setCheck(null); setAdded(null); }} disabled={busy}>
                <SelectTrigger id="missing-tab" className="w-full"><SelectValue placeholder="Choose a tab" /></SelectTrigger>
                <SelectContent>
                  {tabs.data.tabs.map((t) => <SelectItem key={t.name} value={t.name}>{t.name}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : null}
          </div>

          {busy ? (
            <p className="text-muted-foreground flex items-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {dryRun ? "Reading the tab and counting…" : "Adding people…"} A big tab can take a minute.
            </p>
          ) : null}
          {failure ? <ProblemError error={new Error(`${failure} Nothing was added. Try again, and if it fails again tell the CRM team.`)} title="That didn't work" compact /> : null}

          {check && !added ? (
            <div className="space-y-1 rounded-md border p-3 text-sm">
              <p>{formatCount(check.rows)} rows in <strong>{tab}</strong></p>
              <p>{formatCount(check.alreadyInCrm)} already in the CRM (left as they are)</p>
              <p className="font-medium">{formatCount(check.toCreate)} not in the CRM yet</p>
              {check.invalid ? <p className="text-muted-foreground">{formatCount(check.invalid)} rows skipped: not a valid phone number</p> : null}
              {check.toCreate ? (
                <p className="text-muted-foreground pt-1">
                  They will be added as leads with lead source “{source.label}”.
                  {dated ? ` Everyone in this tab is then marked as messaged on ${tab}.` : ""}
                </p>
              ) : <p className="text-muted-foreground pt-1">Everyone in this tab is already in the CRM. Nothing to add.</p>}
            </div>
          ) : null}

          {added ? (
            <div className="space-y-1 rounded-md border border-emerald-600/30 p-3 text-sm">
              <p className="font-medium">Added {formatCount(added.created)} people.</p>
              {added.suppressed ? <p>{formatCount(added.suppressed)} of them are on the unsubscribe list and stay blocked from messages.</p> : null}
              {added.usage ? <p>{formatCount(added.usage.matched)} people marked as messaged on {tab}.</p> : null}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          {added ? <Button onClick={() => reset(false)}>Done</Button> : (
            <>
              <Button variant="outline" onClick={() => start.mutate(true)} disabled={!tab || busy}><Search className="size-4" /> Count</Button>
              <Button onClick={() => start.mutate(false)} disabled={!check || !check.toCreate || busy}>
                <UserPlus className="size-4" /> Add {check?.toCreate ? formatCount(check.toCreate) : ""} people
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
