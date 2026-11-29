"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Download, Loader2, Play, RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { downloadFile } from "@/lib/download";
import { formatDateTime } from "@/lib/format/date";
import { ProblemError } from "@/components/problem-error";
import { StatTile, formatCount } from "@/components/stat-tile";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDiscardPlan, useEditPlan, usePlan, useResuggestWaba, useSaveRule, useUsePlan, useWriteWabaSheet, wabaCsvPath, type DataRow, type Plan, type WabaRow } from "../hooks";
import { DataRowsTable, type DataRuleAction } from "./data-rows-table";
import { RulesPanel } from "./rules-panel";
import { AFTER_REST_BATCHES, REST_MONTHS, monthsAhead } from "../rest";
import { WabaRowsTable, type WabaRuleAction } from "./waba-rows-table";


/** A suggestion takes about a minute; one still building after 10 has stopped. */
const STOPPED_AFTER_MS = 10 * 60_000;

/** One suggestion: review and change it, turn changes into rules, then make the run from it. */
export function PlanView({ id }: { id: string }) {
  const q = usePlan(id);
  if (q.isPending) return <Skeleton className="h-64 w-full" />;
  if (q.isError) return <ProblemError error={q.error} />;
  const plan = q.data;
  const stopped = plan.status === "building" && Date.now() - new Date(plan.updatedAt).getTime() > STOPPED_AFTER_MS;
  if (plan.status === "building" && !stopped) return <p className="text-muted-foreground flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" />Counting every data set, reading registrations and your WABA numbers… this takes about a minute.</p>;
  if (stopped) return <PlanProblem id={plan.id} message="This suggestion stopped before it finished (the server restarted). Set it aside and press Suggest again." />;
  if (plan.status === "failed") return <PlanProblem id={plan.id} message={`The suggestion failed: ${plan.error ?? "no reason given"}. Set it aside and press Suggest again; if it fails again, send this message to CRM Build.`} />;
  return <PlanEditor key={`${plan.id}-${plan.status}`} plan={plan} />;
}

/** A suggestion that never finished: say so and let it be set aside. */
function PlanProblem({ id, message }: { id: string; message: string }) {
  const discard = useDiscardPlan(id);
  return (
    <div role="alert" className="flex flex-wrap items-start gap-3 text-sm text-destructive">
      <span className="flex flex-1 items-start gap-1.5"><AlertCircle className="mt-0.5 size-4 shrink-0" />{message}</span>
      <Button size="sm" variant="outline" disabled={discard.isPending} onClick={() => discard.mutate(undefined, { onSuccess: () => toast.success("Plan set aside"), onError: (e) => toast.error(errorMessage(e)) })}>Set aside</Button>
    </div>
  );
}

function PlanEditor({ plan }: { plan: Plan }) {
  const [data, setData] = useState<DataRow[]>(plan.dataRows);
  const [waba, setWaba] = useState<WabaRow[]>(plan.wabaRows);
  useEffect(() => { setData(plan.dataRows); setWaba(plan.wabaRows); }, [plan]);
  const editable = plan.status === "ready";
  // After the run is made its data sets are fixed, but its WABA numbers can still be changed and written again.
  const wabaEditable = editable || plan.status === "used";
  const edit = useEditPlan(plan.id), use = useUsePlan(plan.id), discard = useDiscardPlan(plan.id), rule = useSaveRule(), sheet = useWriteWabaSheet(plan.id), resuggest = useResuggestWaba(plan.id);
  const ws = plan.facts.wabaSheet;
  // Picking the numbers again runs in the background; the plan polls, and the result is announced once.
  const wabaBusy = !!plan.facts.wabaBuilding;
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !wabaBusy) {
      if (plan.facts.wabaError) toast.error(`WABA numbers could not be picked again: ${plan.facts.wabaError}`);
      else toast.success("WABA numbers picked again. Check them, then Write to WABA Using.");
    }
    wasBusy.current = wabaBusy;
  }, [wabaBusy, plan.facts.wabaError]);
  const [confirm, setConfirm] = useState(false);

  const changedData = useMemo(() => data.filter((r) => { const o = plan.dataRows.find((x) => x.source === r.source); return !o || o.take !== r.take || o.use !== r.use || o.note !== r.note; }), [data, plan.dataRows]);
  const changedWaba = useMemo(() => waba.filter((r) => { const o = plan.wabaRows.find((x) => x.number === r.number); return !o || o.batches !== r.batches || o.use !== r.use || o.note !== r.note; }), [waba, plan.wabaRows]);
  const dirty = changedData.length + changedWaba.length > 0;
  const total = data.filter((r) => r.use).reduce((t, r) => t + r.take, 0);
  const batches = waba.filter((r) => r.use).reduce((t, r) => t + r.batches, 0);
  const needed = Math.ceil(total / plan.settings.batchSize);

  const save = () => edit.mutateAsync({
    ...(changedData.length ? { dataRows: changedData.map((r) => ({ source: r.source, take: r.take, use: r.use, note: r.note })) } : {}),
    ...(changedWaba.length ? { wabaRows: changedWaba.map((r) => ({ number: r.number, batches: r.batches, use: r.use, note: r.note })) } : {}),
  });
  const makeRun = async () => {
    try {
      if (dirty) await save();
      await use.mutateAsync();
      toast.success("Run started. It reserves the people now and writes the Sheet tab when done.");
    } catch (e) { toast.error(errorMessage(e)); }
  };
  const dataRule = (r: DataRow, action: DataRuleAction) => rule.mutate(
    { kind: "data", target: r.source, action, value: action === "max" ? r.take : action === "always" ? (r.take || null) : null, note: r.note },
    { onSuccess: () => { toast.success("Saved as a rule. Every suggestion from now on follows it."); if (action === "never") patchData(r.source, { use: false, take: 0 }); }, onError: (e) => toast.error(errorMessage(e)) });
  const wabaRule = async (r: WabaRow, action: WabaRuleAction) => {
    try {
      if (action === "strike") {
        await rule.mutateAsync({ kind: "waba", target: r.number, action: "never", note: r.note ?? `Spam strike on ${monthsAhead(0)}: never used again` });
        toast.success(`Saved: ${r.number} is never used again.`);
      } else if (action === "rest") {
        const until = monthsAhead(REST_MONTHS);
        await rule.mutateAsync({ kind: "waba", target: r.number, action: "never", until, note: r.note ?? "Spam strike: resting" });
        await rule.mutateAsync({ kind: "waba", target: r.number, action: "batches", value: AFTER_REST_BATCHES, note: "After its spam-strike rest: 2 batches at most" });
        toast.success(`Saved: ${r.number} rests until ${until}, then ${AFTER_REST_BATCHES} batches at most.`);
      } else {
        await rule.mutateAsync({ kind: "waba", target: r.number, action, value: action === "batches" ? r.batches : null, note: r.note });
        toast.success("Saved as a rule. Every suggestion from now on follows it.");
      }
      if (action !== "batches") patchWaba(r.number, { use: false, batches: 0 });
    } catch (e) { toast.error(errorMessage(e)); }
  };
  const patchData = (source: string, p: Partial<DataRow>) => setData((rows) => rows.map((r) => (r.source === source ? { ...r, ...p } : r)));
  const patchWaba = (number: string, p: Partial<WabaRow>) => setWaba((rows) => rows.map((r) => (r.number === number ? { ...r, ...p } : r)));
  const download = () => downloadFile(wabaCsvPath(plan.id), `waba-${plan.sheetTab}.csv`).then((n) => toast.success(`Downloaded ${n}`)).catch((e: unknown) => toast.error(errorMessage(e)));

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <StatTile label="People" value={formatCount(total)} hint={`asked for ${formatCount(plan.settings.total)}`} />
        <StatTile label="Data sets used" value={formatCount(data.filter((r) => r.use && r.take > 0).length)} />
        <StatTile label="Batches on WABA numbers" value={formatCount(batches)} hint={`the run makes ${formatCount(needed)}`} />
        <StatTile label="WABA numbers" value={formatCount(waba.filter((r) => r.use && r.batches > 0).length)} />
      </div>
      {plan.facts.registrationsError ? <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive"><AlertCircle className="mt-0.5 size-4 shrink-0" />Registrations could not be read from Master Leads Data, so data sets are judged on sales only: {plan.facts.registrationsError}</p> : null}
      {plan.facts.wabaLiveAt && !plan.facts.wabaLiveError ? <p className="text-muted-foreground text-sm">WABA ratings checked live with Meta at {formatDateTime(plan.facts.wabaLiveAt)}.</p> : null}
      {plan.facts.wabaLiveError ? <p role="alert" className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400"><AlertCircle className="mt-0.5 size-4 shrink-0" />Meta check: {plan.facts.wabaLiveError}</p> : null}
      {plan.facts.wabaHistoryNote ? <p role="alert" className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400"><AlertCircle className="mt-0.5 size-4 shrink-0" />{plan.facts.wabaHistoryNote}</p> : null}
      {plan.facts.wabaError ? <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive"><AlertCircle className="mt-0.5 size-4 shrink-0" />WABA numbers could not be suggested: {plan.facts.wabaError}</p> : null}
      {batches !== needed && waba.length ? <p className="text-sm text-amber-700 dark:text-amber-400">The numbers below carry {formatCount(batches)} batches; this run makes {formatCount(needed)}. Change a number&apos;s batches or tick a spare.</p> : null}
      {plan.status === "used" ? (
        <p className="flex flex-wrap items-center gap-2 text-sm"><CheckCircle2 className="size-4 text-emerald-600" />Used for a run {plan.usedAt ? formatDateTime(plan.usedAt) : ""}.
          {plan.runId ? <Link href={`/batches/${plan.runId}`} className="underline">Open the run</Link> : null}
          <Button size="sm" variant="outline" onClick={download}><Download className="mr-2 size-4" />Batch → WABA list (CSV)</Button>
          <Button size="sm" variant="outline" disabled={sheet.isPending || wabaBusy} onClick={() => sheet.mutate(undefined, { onSuccess: (p) => (p.facts.wabaSheet?.error ? toast.error(p.facts.wabaSheet.error) : toast.success("Written to WABA Using")), onError: (e) => toast.error(errorMessage(e)) })}>
            {sheet.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}Write to WABA Using</Button>
          <Button size="sm" variant="outline" disabled={resuggest.isPending || wabaBusy} onClick={() => resuggest.mutate(undefined, { onSuccess: () => toast.success("Picking the numbers again in the background: a live Meta check, then your rotation. About half a minute; the list refreshes by itself."), onError: (e) => toast.error(errorMessage(e)) })}>
            {resuggest.isPending || wabaBusy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <RefreshCw className="mr-2 size-4" />}{wabaBusy ? "Picking numbers again…" : "Suggest WABA numbers again"}</Button>
          <Button size="sm" variant="outline" disabled={!changedWaba.length || edit.isPending || wabaBusy} onClick={() => save().then(() => toast.success("WABA changes saved. Press Write to WABA Using to put them in the sheet.")).catch((e: unknown) => toast.error(errorMessage(e)))}>
            {edit.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}Save WABA changes</Button></p>
      ) : null}
      {wabaBusy ? <p className="text-muted-foreground flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" />Picking the WABA numbers again: live Meta check, then your rotation. About half a minute; this page refreshes by itself.</p> : null}
      {plan.status === "used" && ws ? (
        ws.error
          ? <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive"><AlertCircle className="mt-0.5 size-4 shrink-0" />The WABA numbers were not written to WABA Using ({formatDateTime(ws.at)}): {ws.error}. Press Write to WABA Using to try again.</p>
          : <p className="text-muted-foreground text-sm">{ws.written} WABA numbers written to the WABA Using tab (columns A and B) at {formatDateTime(ws.at)}{ws.cleared ? `; ${ws.cleared} old rows emptied` : ""}.</p>
      ) : null}
      {plan.status === "used" ? null : (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setConfirm(true)} disabled={!editable || total === 0 || use.isPending}>{use.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Play className="mr-2 size-4" />}Use this plan</Button>
          <Button variant="outline" onClick={() => save().then(() => toast.success("Changes saved")).catch((e: unknown) => toast.error(errorMessage(e)))} disabled={!dirty || edit.isPending}>
            {edit.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}Save changes</Button>
          <Button variant="outline" onClick={download}><Download className="mr-2 size-4" />Batch → WABA list (CSV)</Button>
          <Button variant="ghost" onClick={() => discard.mutate(undefined, { onSuccess: () => toast.success("Plan set aside"), onError: (e) => toast.error(errorMessage(e)) })} disabled={discard.isPending}>Set aside</Button>
        </div>
      )}
      {edit.isError ? <ProblemError error={edit.error} /> : null}
      {use.isError ? <ProblemError error={use.error} /> : null}
      <Tabs defaultValue="data">
        <TabsList>
          <TabsTrigger value="data">Data sets</TabsTrigger>
          <TabsTrigger value="waba">WABA numbers</TabsTrigger>
          <TabsTrigger value="rules">Your rules</TabsTrigger>
        </TabsList>
        <TabsContent value="data"><DataRowsTable rows={data} editable={editable} onChange={patchData} onRule={dataRule} onUntickAll={() => setData((rows) => rows.map((r) => ({ ...r, use: false, take: 0 })))} /></TabsContent>
        <TabsContent value="waba"><WabaRowsTable rows={waba} editable={wabaEditable} onChange={patchWaba} onRule={wabaRule} onUntickAll={() => setWaba((rows) => rows.map((r) => ({ ...r, use: false })))} /></TabsContent>
        <TabsContent value="rules"><RulesPanel /></TabsContent>
      </Tabs>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Make the run for {plan.sheetTab}?</AlertDialogTitle>
            <AlertDialogDescription>
              {formatCount(total)} people from {formatCount(data.filter((r) => r.use && r.take > 0).length)} data sets, in {formatCount(needed)} batches of {formatCount(plan.settings.batchSize)}, written to the Sheet tab
              “{plan.sheetTab}” (a copy of Temp). Anyone messaged in the last {plan.settings.skipDays} days, customers, unsubscribed people and odd names are left out.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction onClick={() => void makeRun()}>Make the run</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
