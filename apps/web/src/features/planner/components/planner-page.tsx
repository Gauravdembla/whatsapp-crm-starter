"use client";

import { useState } from "react";
import { Loader2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { APP_TIMEZONE } from "@/lib/format/date";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreatePlan, usePlans } from "../hooks";
import { AutoPlanCard } from "./auto-plan-card";
import { PlanChips } from "./plan-chips";
import { PlanView } from "./plan-view";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: APP_TIMEZONE });
/** Offered in the time box; any "h AM/PM" can be typed (15 Oct 2026: a 6 PM webinar). An evening time names its batches "-Eve". */
const TIMES = ["11 AM", "06 PM", "07 PM"] as const;

/** The run planner: the CRM suggests the day's data sets and WABA numbers the way the owner picks them. */
export function PlannerPage() {
  const plans = usePlans();
  const create = useCreatePlan();
  const [chosen, setChosen] = useState<string | null>(null);
  const [date, setDate] = useState(today);
  const [time, setTime] = useState<string>("11 AM");
  const [total, setTotal] = useState("100000");
  const [skip, setSkip] = useState("7");
  const [test, setTest] = useState("1000");
  const [testBudget, setTestBudget] = useState("5000");
  // Warm people first (the owner, 24 Oct 2026): Yes-pressers and webinar attendees, with their own rest and a share for splitting days.
  const [warmYes, setWarmYes] = useState("0");
  const [warmAtt, setWarmAtt] = useState("0");
  const [warmShare, setWarmShare] = useState("100");
  const [warmRest, setWarmRest] = useState("1");
  const shown = plans.data?.data.filter((p) => p.status !== "discarded") ?? [];
  const current = chosen && shown.some((p) => p.id === chosen) ? chosen : shown[0]?.id ?? null;
  const suggest = () => create.mutate(
    { targetDate: date, webinarTime: time, total: Number(total), skipDays: Number(skip), testSize: Number(test), testBudget: Number(testBudget), batchSize: 1000,
      warmYesDays: Number(warmYes), warmAttendedDays: Number(warmAtt), warmShare: Number(warmShare), warmRestDays: Number(warmRest) },
    { onSuccess: (p) => { setChosen(p.id); toast.success("Working out the suggestion"); }, onError: (e) => toast.error(errorMessage(e)) },
  );
  const badTotal = !(Number(total) >= 1000), badSkip = !(Number(skip) >= 0), badTest = !(Number(test) >= 0) || !(Number(testBudget) >= 0) || !/^\d{1,2}(:\d{2})?\s*(AM|PM)$/i.test(time);
  const badWarm = !(Number(warmYes) >= 0) || !(Number(warmAtt) >= 0) || !(Number(warmShare) >= 1 && Number(warmShare) <= 100) || !(Number(warmRest) >= 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Plan a run" description="The CRM suggests which data sets to take and how many from each (by registrations and sales), and which WABA numbers send them (by your rotation). Accept, change or reject anything; turn a change into a rule and every later suggestion follows it." />
      <Card>
        <CardContent className="flex flex-wrap items-end gap-4 pt-6">
          <div className="space-y-1.5"><Label htmlFor="pl-date">Webinar date</Label><Input id="pl-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" /></div>
          <div className="space-y-1.5">
            <Label htmlFor="pl-time">Time</Label>
            <Input id="pl-time" list="webinar-times" value={time} onChange={(e) => setTime(e.target.value)} className="w-28" placeholder="11 AM" aria-invalid={!/^\d{1,2}(:\d{2})?\s*(AM|PM)$/i.test(time)} />
            <datalist id="webinar-times">{TIMES.map((t) => <option key={t} value={t} />)}</datalist>
          </div>
          <div className="space-y-1.5"><Label htmlFor="pl-total">People</Label><Input id="pl-total" type="number" min={1000} step={1000} value={total} onChange={(e) => setTotal(e.target.value)} className="w-32" aria-invalid={badTotal} /></div>
          <div className="space-y-1.5"><Label htmlFor="pl-skip">Skip anyone messaged in the last (days)</Label><Input id="pl-skip" type="number" min={0} value={skip} onChange={(e) => setSkip(e.target.value)} className="w-28" aria-invalid={badSkip} /></div>
          <div className="space-y-1.5"><Label htmlFor="pl-test">Test size for untried data sets</Label><Input id="pl-test" type="number" min={0} step={100} value={test} onChange={(e) => setTest(e.target.value)} className="w-28" aria-invalid={badTest} /></div>
          <div className="space-y-1.5"><Label htmlFor="pl-budget">People kept for tests</Label><Input id="pl-budget" type="number" min={0} step={1000} value={testBudget} onChange={(e) => setTestBudget(e.target.value)} className="w-28" aria-invalid={!(Number(testBudget) >= 0)} /></div>
          <Button onClick={suggest} disabled={create.isPending || badTotal || badSkip || badTest || badWarm || !date}>
            {create.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Wand2 className="mr-2 size-4" />}Suggest
          </Button>
          <div className="flex w-full flex-wrap items-end gap-4 border-t pt-4">
            <p className="text-muted-foreground w-full text-sm"><strong className="text-foreground">Warm people first.</strong> People who pressed Yes on an invitation, or attended a webinar, are taken before the data sets. 0 days turns that half off. Use a share below 100% to split them over two days: the second day&apos;s 1-day rest leaves out whoever the first day took.</p>
            <div className="space-y-1.5"><Label htmlFor="pl-wyes">Pressed Yes in the last (days)</Label><Input id="pl-wyes" type="number" min={0} value={warmYes} onChange={(e) => setWarmYes(e.target.value)} className="w-28" /></div>
            <div className="space-y-1.5"><Label htmlFor="pl-watt">Attended a webinar in the last (days)</Label><Input id="pl-watt" type="number" min={0} value={warmAtt} onChange={(e) => setWarmAtt(e.target.value)} className="w-28" /></div>
            <div className="space-y-1.5"><Label htmlFor="pl-wshare">Take (%)</Label><Input id="pl-wshare" type="number" min={1} max={100} value={warmShare} onChange={(e) => setWarmShare(e.target.value)} className="w-24" aria-invalid={!(Number(warmShare) >= 1 && Number(warmShare) <= 100)} /></div>
            <div className="space-y-1.5"><Label htmlFor="pl-wrest">Their rest (days)</Label><Input id="pl-wrest" type="number" min={0} value={warmRest} onChange={(e) => setWarmRest(e.target.value)} className="w-24" /></div>
          </div>
        </CardContent>
      </Card>
      <AutoPlanCard onPick={setChosen} />
      {create.isError ? <ProblemError error={create.error} /> : null}
      {plans.isError ? <ProblemError error={plans.error} /> : null}
      {shown.length ? <PlanChips plans={shown.slice(0, 8)} current={current} onPick={setChosen} /> : null}
      {current ? <PlanView id={current} /> : plans.isSuccess ? <p className="text-muted-foreground text-sm">No plans yet. Pick the webinar and press Suggest.</p> : null}
    </div>
  );
}
