"use client";

import { useMemo } from "react";
import { ClipboardList, Layers, Lock, Wand2 } from "lucide-react";
import { useBatches } from "@/features/batches/hooks";
import { AudienceBuilder } from "@/components/audience-builder";
import { formatCount } from "@/components/stat-tile";
import { ProblemError } from "@/components/problem-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/format/date";
import { cn } from "@/lib/utils";
import { parsePhones, type AudienceMode, type WizardState } from "../wizard-state";

const MODES: { mode: AudienceMode; label: string; hint: string; icon: typeof Layers }[] = [
  { mode: "audience", label: "Build an audience", hint: "Sources, exclusions and a live count", icon: Wand2 },
  { mode: "batch", label: "A ready batch", hint: "One batch from a run", icon: Layers },
  { mode: "phones", label: "Paste numbers", hint: "One per line, optional name/email", icon: ClipboardList },
];

interface Props {
  state: WizardState;
  update: (patch: Partial<WizardState>) => void;
}

export function AudienceStep({ state, update }: Props) {
  const batches = useBatches({ status: "ready", limit: 100 }, state.audienceMode === "batch");
  const batchRows = useMemo(() => batches.data?.pages.flatMap((p) => p.data) ?? [], [batches.data]);
  const phones = useMemo(() => parsePhones(state.phonesText), [state.phonesText]);

  if (state.audienceMode === "locked") {
    return (
      <div className="flex items-start gap-3 rounded-lg border p-4 text-sm">
        <Lock className="mt-0.5 size-4 text-muted-foreground" />
        <div>
          <p className="font-medium">Audience is fixed for this campaign</p>
          <p className="text-muted-foreground">
            {state.lockedAudience?.type === "parent_failed" ? "It re-targets the failed recipients of its parent campaign." : `It targets ${formatCount(state.lockedAudience?.type === "contact_ids" ? state.lockedAudience.contactIds.length : 0)} selected contacts.`}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        {MODES.map((m) => (
          <button
            key={m.mode} type="button" onClick={() => update({ audienceMode: m.mode })} aria-pressed={state.audienceMode === m.mode}
            className={cn("flex items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-accent/40", state.audienceMode === m.mode && "border-primary bg-accent/40 ring-1 ring-primary")}
          >
            <m.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span><span className="block text-sm font-medium">{m.label}</span><span className="block text-xs text-muted-foreground">{m.hint}</span></span>
          </button>
        ))}
      </div>

      {state.audienceMode === "audience" ? (
        <AudienceBuilder value={state.audience} onChange={(audience) => update({ audience })} />
      ) : null}

      {state.audienceMode === "batch" ? (
        <div className="space-y-2">
          <Label htmlFor="aud-batch">Ready batch</Label>
          {batches.isPending ? <Skeleton className="h-9 w-full max-w-md" /> : batches.isError ? <ProblemError error={batches.error} compact /> : (
            <Select value={state.batchId ?? ""} onValueChange={(v) => update({ batchId: v })}>
              <SelectTrigger id="aud-batch" className="w-full max-w-md"><SelectValue placeholder={batchRows.length ? "Choose a batch" : "No ready batches"} /></SelectTrigger>
              <SelectContent>
                {batchRows.map((b) => <SelectItem key={b.id} value={b.id}>{b.label} · {formatCount(b.memberCount)} members · {formatDateTime(b.createdAt)}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {batches.data?.pages.at(-1)?.pageInfo.hasMore ? <button type="button" className="text-xs text-primary underline" onClick={() => batches.fetchNextPage()}>Load more batches</button> : null}
          <p className="text-xs text-muted-foreground">Only batches with status <em>ready</em> are listed. Create batches from a run on the Batches page.</p>
        </div>
      ) : null}

      {state.audienceMode === "phones" ? (
        <div className="space-y-2">
          <Label htmlFor="aud-phones">Phone numbers</Label>
          <Textarea id="aud-phones" rows={10} className="max-w-xl font-mono text-sm" placeholder={"9876543210\n919876543211,Priya\n+91 98765 43212,Rahul,rahul@example.com"} value={state.phonesText} onChange={(e) => update({ phonesText: e.target.value })} />
          <p className="text-xs text-muted-foreground">{formatCount(phones.length)} valid numbers (duplicates dropped). Indian numbers without a country code are treated as +91 by the API.</p>
        </div>
      ) : null}
    </div>
  );
}
