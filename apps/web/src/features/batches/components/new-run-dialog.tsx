"use client";

import { BATCH_LABEL_END, batchLabel, istDateLabel } from "@aoe/shared";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { useCreateRun } from "@/features/batches/hooks";
import { dailySendAudience, hasSource } from "@/features/audience/state";
import type { AudienceDefinition } from "@/features/audience/types";
import { AudienceBuilder } from "@/components/audience-builder";
import { formatCount } from "@/components/stat-tile";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Target = "none" | "csv" | "sheet";

const freshAudience = (): Required<AudienceDefinition> => {
  return dailySendAudience(1000);
};

/**
 * A run is an audience plus batch maths. The default is the old behaviour — the next N fresh
 * leads, oldest first — but any source can be added, and the live count shows the effect first.
 */
export function NewRunDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const create = useCreateRun();
  const router = useRouter();
  const [audience, setAudience] = useState<Required<AudienceDefinition>>(freshAudience);
  const [batchSize, setBatchSize] = useState("1000");
  const [prefix, setPrefix] = useState("Batch");
  const [suffix, setSuffix] = useState("");
  const [end, setEnd] = useState(BATCH_LABEL_END);
  const [target, setTarget] = useState<Target>("none");
  const [sheetTab, setSheetTab] = useState("");
  const size = Number(batchSize);
  const n = audience.limit ?? 0;
  const today = istDateLabel();
  const tabBase = suffix.trim() || today;
  const tab = sheetTab.trim() || tabBase;
  const badTab = /[\\/?*[\]:]/.test(tab);
  const badEnd = !/^[A-Za-z0-9_-]*$/.test(end.trim());
  const valid = hasSource(audience) && Number.isInteger(n) && n > 0 && Number.isInteger(size) && size > 0 && !badTab && !badEnd;
  const batches = valid ? Math.ceil(n / size) : 0;
  const label = (seq: number) => batchLabel(prefix, seq, suffix.trim() || today, end);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    create.mutateAsync({ audience, batchSize: size, labelPrefix: prefix.trim() || undefined, labelSuffix: suffix.trim() || undefined, labelEnd: end.trim(), exportTarget: target, ...(sheetTab.trim() ? { sheetTab: sheetTab.trim() } : {}) })
      .then((run) => { toast.success(`Reserving up to ${formatCount(n)} contacts into ${batches} batches`); onOpenChange(false); router.push(`/batches/${run.id}`); })
      .catch(() => undefined);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!create.isPending) { onOpenChange(o); create.reset(); } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <form onSubmit={submit} className="space-y-6" noValidate>
          <DialogHeader>
            <DialogTitle>New batch run</DialogTitle>
            <DialogDescription>Reserves contacts from the audience below, splits them into batches and records the use.</DialogDescription>
          </DialogHeader>

          <AudienceBuilder value={audience} onChange={setAudience} />

          <div className="grid gap-4 sm:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="nr-size">Batch size</Label>
              <Input id="nr-size" type="number" min={1} value={batchSize} onChange={(e) => setBatchSize(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nr-prefix">Label prefix</Label>
              <Input id="nr-prefix" value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="Batch" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nr-suffix">Label suffix</Label>
              <Input id="nr-suffix" value={suffix} onChange={(e) => setSuffix(e.target.value)} placeholder={`today: ${today}`} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nr-end">Label ending</Label>
              <Input id="nr-end" value={end} onChange={(e) => setEnd(e.target.value)} placeholder="none" aria-invalid={badEnd} />
              {badEnd ? <p className="text-xs text-destructive">Use letters, digits, - or _ only</p> : null}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nr-target">Export</Label>
            <Select value={target} onValueChange={(v) => setTarget(v as Target)}>
              <SelectTrigger id="nr-target" className="w-full sm:w-80"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No export (use in campaigns here)</SelectItem>
                <SelectItem value="csv">CSV file</SelectItem>
                <SelectItem value="sheet">Google Sheet</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
              <Label htmlFor="nr-tab">Run name: the webinar&apos;s date and time</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="nr-tab" value={sheetTab} onChange={(e) => setSheetTab(e.target.value)} placeholder={tabBase} className="w-full sm:w-80" aria-invalid={badTab} />
                {["11 AM", "07 PM"].map((t) => (
                  <Button key={t} type="button" size="sm" variant={tab === `${tabBase} - ${t}` ? "default" : "outline"} onClick={() => setSheetTab(`${tabBase} - ${t}`)}>{t}</Button>
                ))}
              </div>
              <p className={badTab ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                {badTab ? "A name cannot contain / \\ ? * [ ] :" : <>Shown as the run&apos;s name in Batches{target === "sheet" ? <> and used as the Sheet tab: <span className="font-mono">{tab}</span></> : null}. Pick a time when there are two webinars in a day.</>}
              </p>
            </div>
          {valid ? (
            <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
              {batches} batch{batches === 1 ? "" : "es"} of up to {formatCount(size)}. Batch names:{" "}
              <strong className="font-mono">{label(1)}</strong>
              {batches > 1 ? <> to <strong className="font-mono">{label(batches)}</strong></> : null}
            </p>
          ) : <p className="text-xs text-muted-foreground">Pick a source, a limit above zero and a batch size.</p>}
          {create.isError ? <ProblemError error={create.error} compact /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>Cancel</Button>
            <Button type="submit" disabled={!valid || create.isPending}>{create.isPending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Start run</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
