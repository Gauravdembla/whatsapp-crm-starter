"use client";

import { CalendarClock, Zap } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime } from "@/lib/format/date";
import { cn } from "@/lib/utils";
import { istToIso, type WizardState } from "../wizard-state";

interface Props {
  state: WizardState;
  update: (patch: Partial<WizardState>) => void;
  summary: { label: string; value: React.ReactNode }[];
}

export function ScheduleStep({ state, update, summary }: Props) {
  const iso = state.scheduleType === "scheduled" ? istToIso(state.scheduledAtLocal) : null;
  const inPast = iso ? new Date(iso).getTime() < Date.now() : false;
  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="space-y-4 lg:col-span-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            { type: "immediate", label: "Send now", hint: "Starts as soon as you submit", icon: Zap },
            { type: "scheduled", label: "Schedule", hint: "Pick a date and time in IST", icon: CalendarClock },
          ] as const).map((o) => (
            <button
              key={o.type} type="button" aria-pressed={state.scheduleType === o.type} onClick={() => update({ scheduleType: o.type })}
              className={cn("flex items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-accent/40", state.scheduleType === o.type && "border-primary bg-accent/40 ring-1 ring-primary")}
            >
              <o.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span><span className="block text-sm font-medium">{o.label}</span><span className="block text-xs text-muted-foreground">{o.hint}</span></span>
            </button>
          ))}
        </div>
        {state.scheduleType === "scheduled" ? (
          <div className="space-y-1.5">
            <Label htmlFor="sched-at">Start at (IST)</Label>
            <Input id="sched-at" type="datetime-local" className="max-w-xs" value={state.scheduledAtLocal} onChange={(e) => update({ scheduledAtLocal: e.target.value })} aria-invalid={inPast || (state.scheduledAtLocal !== "" && !iso)} />
            <p className={cn("text-xs", inPast ? "text-destructive" : "text-muted-foreground")}>
              {iso ? (inPast ? "That time is in the past; the campaign would start immediately." : `Starts ${formatDateTime(iso)} IST`) : "Choose a date and time."}
            </p>
          </div>
        ) : null}
      </div>
      <div className="lg:col-span-2">
        <h3 className="mb-2 text-sm font-medium">Summary</h3>
        <dl className="divide-y rounded-lg border text-sm">
          {summary.map((s) => (
            <div key={s.label} className="flex items-start justify-between gap-3 px-3 py-2">
              <dt className="text-muted-foreground">{s.label}</dt>
              <dd className="text-right font-medium">{s.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
