"use client";

import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Clock, Loader2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useAutoPlan, useRunAutoPlan, useSaveAutoPlan, type AutoPlanSettings } from "../hooks";

const TIMES = ["11 AM", "06 PM", "07 PM"] as const;

/** the owner (8 Oct 2026): the day's plan is built at 04:30, before he arrives; he checks it and presses Use. */
export function AutoPlanCard({ onPick }: { onPick: (planId: string) => void }) {
  const auto = useAutoPlan();
  const save = useSaveAutoPlan();
  const run = useRunAutoPlan();
  const [form, setForm] = useState<AutoPlanSettings | null>(null);
  useEffect(() => { if (auto.data) setForm(auto.data.settings); }, [auto.data]);
  if (auto.isPending || !form) return <Skeleton className="h-28 w-full" />;
  if (auto.isError) return <ProblemError error={auto.error} title="The automatic plan's settings couldn't be loaded" />;
  const last = auto.data.lastRun;
  const changed = JSON.stringify(form) !== JSON.stringify(auto.data.settings);
  const bad = !(form.total >= 1000) || !(form.skipDays >= 0) || !(form.testSize >= 0) || !(form.testBudget >= 0) || !/^\d{1,2}(:\d{2})?\s*(AM|PM)$/i.test(form.webinarTime);
  const set = (p: Partial<AutoPlanSettings>) => setForm((f) => (f ? { ...f, ...p } : f));
  const doSave = (p: AutoPlanSettings) => save.mutate(p, { onSuccess: (s) => toast.success(s.settings.enabled ? `Automatic plan on: every day at ${s.time} IST.` : "Automatic plan switched off."), onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle className="flex items-center gap-2 text-base"><Clock className="size-4" />Automatic plan, {auto.data.time}</CardTitle>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={form.enabled} disabled={save.isPending} onCheckedChange={(on) => { const next = { ...form, enabled: on }; setForm(next); doSave(next); }} aria-label="Automatic plan on or off" />
          {form.enabled ? "On" : "Off"}
        </label>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Every hour the CRM reads the upcoming webinar&apos;s date and time from the Current Webinar tab of the scheduler sheet. Once that webinar is within 12 hours and has no plan yet, it builds one: a live Meta check, yesterday&apos;s senders from its own records, your rules.
          Open this page, check it, press Use this plan. A second webinar in the day, or a changed time, gets its own plan; a plan you made by hand for the same webinar is left alone, and an automatic plan nobody used is removed once its day has passed.
        </p>
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="ap-time">If the sheet can&apos;t be read, plan today&apos;s</Label>
            <Input id="ap-time" list="auto-webinar-times" value={form.webinarTime} onChange={(e) => set({ webinarTime: e.target.value })} className="w-28" aria-invalid={!/^\d{1,2}(:\d{2})?\s*(AM|PM)$/i.test(form.webinarTime)} />
            <datalist id="auto-webinar-times">{TIMES.map((t) => <option key={t} value={t} />)}</datalist>
          </div>
          <div className="space-y-1.5"><Label htmlFor="ap-total">People</Label><Input id="ap-total" type="number" min={1000} step={1000} value={form.total} onChange={(e) => set({ total: Number(e.target.value) || 0 })} className="w-32" aria-invalid={!(form.total >= 1000)} /></div>
          <div className="space-y-1.5"><Label htmlFor="ap-skip">Skip anyone messaged in the last (days)</Label><Input id="ap-skip" type="number" min={0} value={form.skipDays} onChange={(e) => set({ skipDays: Number(e.target.value) || 0 })} className="w-28" /></div>
          <div className="space-y-1.5"><Label htmlFor="ap-test">Test size for untried data sets</Label><Input id="ap-test" type="number" min={0} step={100} value={form.testSize} onChange={(e) => set({ testSize: Number(e.target.value) || 0 })} className="w-28" /></div>
          <div className="space-y-1.5"><Label htmlFor="ap-budget">People kept for tests</Label><Input id="ap-budget" type="number" min={0} step={1000} value={form.testBudget} onChange={(e) => set({ testBudget: Number(e.target.value) || 0 })} className="w-28" /></div>
          <Button size="sm" variant="outline" disabled={!changed || bad || save.isPending} onClick={() => doSave(form)}>{save.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}Save</Button>
          <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate(undefined, { onSuccess: (s) => { const r = s.lastRun; if (r?.error) toast.error(r.error); else if (r?.skipped) toast.message(r.skipped); else { toast.success(`Building ${r?.sheetTab}: about a minute.`); if (r?.planId) onPick(r.planId); } }, onError: (e) => toast.error(errorMessage(e)) })}>
            {run.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Wand2 className="mr-2 size-4" />}Build today&apos;s plan now
          </Button>
        </div>
        {last ? (
          last.error
            ? <p role="alert" className="flex items-start gap-1.5 text-destructive"><AlertCircle className="mt-0.5 size-4 shrink-0" />Last run {formatDateTime(last.at)} failed: {last.error}. Press Build today&apos;s plan now; if it fails again, send this message to CRM Build.</p>
            : last.skipped
              ? <p className="text-muted-foreground">Last run {formatDateTime(last.at)}: {last.skipped}.{last.planId ? <> <button type="button" className="underline" onClick={() => onPick(last.planId!)}>Open it</button></> : null}</p>
              : <p className="flex items-center gap-1.5"><CheckCircle2 className="size-4 text-emerald-600" />Last run {formatDateTime(last.at)} made {last.sheetTab}{last.note ? ` (${last.note})` : ""}{last.removed ? ` and removed ${last.removed} unused plan${last.removed === 1 ? "" : "s"} from earlier days` : ""}.{last.planId ? <> <button type="button" className="underline" onClick={() => onPick(last.planId!)}>Open it</button></> : null}</p>
        ) : <p className="text-muted-foreground">Not run yet. It checks every hour.</p>}
      </CardContent>
    </Card>
  );
}
