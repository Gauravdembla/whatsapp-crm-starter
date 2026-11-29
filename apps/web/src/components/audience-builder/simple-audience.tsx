"use client";

import { useCallback, useEffect, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { leadSourceLabel } from "@aoe/shared";
import { useAudiencePreview } from "@/features/audience/hooks";
import { ALL_LEADS } from "@/features/audience/state";
import type { AudienceDefinition, AudienceExclude, AudienceInclude, AudienceOrder } from "@/features/audience/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { cn } from "@/lib/utils";
import { LeadSourcePicker } from "./lead-source-picker";
import { QuotaRows, type Quota } from "./quota-rows";
import { AudienceSummary } from "./audience-summary";

const DAY_PRESETS = [3, 30, 60, 90] as const;
const REPLIED_PRESETS = [3, 5, 30] as const;

const ORDERS: { value: AudienceOrder; label: string }[] = [
  { value: "oldest_first", label: "Waiting longest" },
  { value: "newest_first", label: "Newest first" },
  { value: "random", label: "Mixed up" },
];

/**
 * True when the audience says only what this screen can say, so an audience built here — or a
 * plain one — opens here, and anything richer opens in the full builder instead.
 */
export function isSimpleAudience(a: Required<AudienceDefinition>): boolean {
  const i = a.include;
  const onlyAllLeadsOrSources =
    (i.filter === null || JSON.stringify(i.filter) === JSON.stringify(ALL_LEADS)) &&
    !i.allFresh && !(i.campaignIds ?? []).length && !(i.batchLabels ?? []).length &&
    !(i.tags ?? []).length && !(i.contactIds ?? []).length && !(i.phones ?? []).length;
  const e = a.exclude;
  const plainExclusions =
    !e.includeRecentlyContacted && e.webinarTag === null &&
    !(e.leadSources ?? []).length && !(e.tags ?? []).length && !(e.campaignIds ?? []).length;
  return onlyAllLeadsOrSources && plainExclusions;
}

interface Props {
  value: Required<AudienceDefinition>;
  onChange: (next: Required<AudienceDefinition>) => void;
  /** Off in the batch dialog, where the run's own size box is the number that matters. */
  showLimit?: boolean;
  onAdvanced: () => void;
  className?: string;
}

/**
 * The daily send, as three questions. Everything else the audience can express lives behind
 * "More options" — this screen is for the job done every morning.
 */
export function SimpleAudience({ value, onChange, showLimit = true, onAdvanced, className }: Props) {
  const quotas = (value.include.leadSourceQuotas ?? []) as Quota[];
  const sources = quotas.length ? quotas.map((q) => q.source) : (value.include.leadSources ?? []);
  const cooldown = value.exclude.cooldown === true;
  const days = cooldown ? null : value.exclude.recentlyContactedDays;
  const replied = value.include.repliedInterestedDays ?? null;
  const [split, setSplit] = useState(quotas.length > 0);

  const set = useCallback(
    (patch: { include?: Partial<AudienceInclude>; exclude?: Partial<AudienceExclude>; limit?: number | null; order?: AudienceOrder; topUp?: boolean }) =>
      onChange({
        ...value,
        include: { ...value.include, ...(patch.include ?? {}) },
        exclude: { ...value.exclude, ...(patch.exclude ?? {}) },
        ...(patch.limit !== undefined ? { limit: patch.limit } : {}),
        ...(patch.order !== undefined ? { order: patch.order } : {}),
        ...(patch.topUp !== undefined ? { topUp: patch.topUp } : {}),
      }),
    [onChange, value],
  );

  // Picking data sets narrows the base; clearing them goes back to every lead.
  const setSources = (picked: string[]) => {
    const keep = quotas.filter((q) => picked.includes(q.source));
    const added = picked.filter((p) => !keep.some((q) => q.source === p)).map((source) => ({ source, limit: 1000 }));
    const nextQuotas = split ? [...keep, ...added] : [];
    set({
      include: {
        leadSources: split ? [] : picked,
        leadSourceQuotas: nextQuotas,
        filter: picked.length ? null : ALL_LEADS,
      },
      ...(picked.length ? {} : { topUp: false }),
    });
  };

  const setQuotas = (next: Quota[]) =>
    set({ include: { leadSourceQuotas: next, leadSources: [], filter: next.length ? null : ALL_LEADS } });

  const toggleSplit = (on: boolean) => {
    setSplit(on);
    if (on) set({ include: { leadSourceQuotas: sources.map((source) => ({ source, limit: 1000 })), leadSources: [] } });
    else set({ include: { leadSourceQuotas: [], leadSources: sources } });
  };


  // An audience that has not been narrowed yet means every lead; the screen never sits countless.
  const base = value.include.filter === null && !sources.length && replied === null ? { ...value, include: { ...value.include, filter: ALL_LEADS } } : value;
  const preview = useAudiencePreview(base);
  // What each data set can supply, which does not depend on the number typed beside it.
  const available = Object.fromEntries((preview.data?.breakdown.byLeadSource ?? []).map((r) => [r.value, r.available ?? r.count]));

  // A number can never be more than its data set has (the owner, 4 Oct 2026): once a fresh count is in,
  // anything above the supply, the 1,000 default included, comes down to it. 0 means nothing is taken.
  // Data sets with nobody available under the current rules come out of the selection and are greyed
  // out in the list, named in a note (the owner, 4 Oct 2026: ticking a set that gives 0 was confusing).
  const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(new Set());
  const rulesKey = JSON.stringify(value.exclude);
  useEffect(() => { setUnavailable(new Set()); }, [rulesKey]);
  const freshData = !preview.isFetching ? preview.data : undefined;
  useEffect(() => {
    if (!split || !freshData) return;
    const supply = new Map(freshData.breakdown.byLeadSource.filter((r) => r.available !== undefined).map((r) => [r.value, r.available!]));
    if (!supply.size) return;
    const empty = quotas.filter((q) => supply.get(q.source) === 0).map((q) => q.source);
    const kept = quotas
      .filter((q) => supply.get(q.source) !== 0)
      .map((q) => { const have = supply.get(q.source); return have !== undefined && q.limit > have ? { ...q, limit: have } : q; });
    if (empty.length) setUnavailable((prev) => new Set([...prev, ...empty]));
    if (empty.length || kept.some((q, i) => q.limit !== quotas.filter((x) => supply.get(x.source) !== 0)[i]!.limit)) setQuotas(kept);
    // Runs when a count arrives; quotas and setQuotas follow from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freshData, split]);


  const setMode = (mode: "leads" | "replied") => {
    if (mode === "replied") set({ include: { repliedInterestedDays: 3, leadSources: [], leadSourceQuotas: [], filter: null }, exclude: { recentlyContactedDays: null, cooldown: false, includeRecentlyContacted: false }, topUp: false });
    else set({ include: { repliedInterestedDays: null, filter: ALL_LEADS }, exclude: { recentlyContactedDays: 3 } });
  };

  return (
    <div className={cn("space-y-5", className)}>
      <div className="space-y-2">
        <Label>Who to message?</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant={replied === null ? "default" : "outline"} onClick={() => setMode("leads")}>Leads</Button>
          <Button type="button" size="sm" variant={replied !== null ? "default" : "outline"} onClick={() => setMode("replied")}>People who replied yes</Button>
        </div>
        {replied !== null ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm">Replied yes in the last</span>
              {REPLIED_PRESETS.map((d) => (
                <Button key={d} type="button" size="sm" variant={replied === d ? "default" : "outline"} onClick={() => set({ include: { repliedInterestedDays: d } })}>
                  {d} days
                </Button>
              ))}
              <Input
                type="number" min={1} max={365} inputMode="numeric" className="w-24" aria-label="Days since the yes reply"
                value={replied} onChange={(e) => set({ include: { repliedInterestedDays: e.target.value ? Math.min(365, Math.max(1, Number(e.target.value))) : 3 } })}
              />
            </div>
            <p className="text-muted-foreground text-xs">
              Everyone whose typed reply in that window was read as interested (yes, I want, send details, how to join). Corrections made on Contacts → Replies count.
              They are taken whenever they were last messaged; unsubscribed people are never included.
            </p>
          </>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {showLimit ? (
          <div className="space-y-1.5">
            <Label htmlFor="sa-limit">How many people today?</Label>
            <Input
              id="sa-limit"
              type="number"
              min={1}
              inputMode="numeric"
              value={value.limit ?? ""}
              placeholder="Everyone who matches"
              onChange={(e) => set({ limit: e.target.value ? Math.max(1, Number(e.target.value)) : null })}
            />
            <p className="text-muted-foreground text-xs">{value.topUp ? "Top up needs a total: the number of people in all." : "Leave empty to message everyone who matches."}</p>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="sa-order">Who goes first?</Label>
          <SearchableSelect
            id="sa-order"
            options={ORDERS.map((o) => ({ value: o.value, label: o.label }))}
            value={value.order}
            onChange={(v) => set({ order: v as AudienceOrder })}
          />
          <p className="text-muted-foreground text-xs">Waiting longest takes the never-messaged first, then whoever has gone longest without one.</p>
        </div>
      </div>

      {replied === null ? (<>
      <div className="space-y-2">
        <Label htmlFor="sa-days">Skip anyone messaged in the last…</Label>
        <div className="flex flex-wrap items-center gap-2">
          {DAY_PRESETS.map((d) => (
            <Button
              key={d}
              type="button"
              size="sm"
              variant={days === d ? "default" : "outline"}
              onClick={() => set({ exclude: { recentlyContactedDays: d, cooldown: false } })}
            >
              {d} days
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant={cooldown ? "default" : "outline"}
            onClick={() => set({ exclude: { cooldown: true } })}
            title="Rest each person by how they behaved: 3 days if they read or replied, 10 if delivered but unread, 30 if no sign of life"
          >
            Cooldown rules
          </Button>
          <Input
            id="sa-days"
            type="number"
            min={0}
            max={365}
            inputMode="numeric"
            className="w-28"
            aria-label="Days since last message"
            value={days ?? ""}
            placeholder="No skip"
            onChange={(e) => set({ exclude: { recentlyContactedDays: e.target.value ? Number(e.target.value) : null, cooldown: false } })}
          />
          {days !== null || cooldown ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => set({ exclude: { recentlyContactedDays: null, cooldown: false } })}>
              Do not skip anyone
            </Button>
          ) : null}
        </div>
        {cooldown ? (
          <p className="text-muted-foreground text-xs">
            Cooldown rests each person by how they behaved in the last 30 days: <strong>3 days</strong> if they read or replied (at most 8 sends in 30 days), <strong>10 days</strong> if messages were delivered but never read (at most 4), <strong>30 days</strong> if there is no sign of life (at most 2).
            {value.topUp ? " With top up on, this applies only to the top up." : ""}
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">
            {value.topUp
              ? "With top up on, this applies only to the top up. Your chosen data sets are taken in full, whenever they were last messaged."
              : "People who have never been messaged are always included — they have no last message to skip on."}
          </p>
        )}
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={value.exclude.nameHasSpecialCharacters} onChange={(e) => set({ exclude: { nameHasSpecialCharacters: e.target.checked } })} className="mt-0.5 size-4" />
        <span>
          Leave out names with smileys, digits or symbols
          <span className="text-muted-foreground block text-xs">Anything but letters, spaces and dots, the same check as the sheet&apos;s Name Special Character column. The run is filled from other leads instead.</span>
        </span>
      </label>

      <div className="space-y-2">
        <Label>Only leads from certain data sets? <span className="text-muted-foreground font-normal">Optional</span></Label>
        <LeadSourcePicker groups value={sources} onChange={setSources} unavailable={split ? unavailable : undefined} />
        {split && unavailable.size ? (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            Not used: {[...unavailable].map(leadSourceLabel).join(", ")}. Nobody in {unavailable.size === 1 ? "it" : "them"} can be messaged under these rules (messaged too recently, customers or unsubscribed).
          </p>
        ) : null}
        {sources.length > 1 || split ? (
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={split} onChange={(e) => toggleSplit(e.target.checked)} className="size-3.5" />
            Choose how many to take from each data set
          </label>
        ) : null}
        {split ? <QuotaRows quotas={quotas} onChange={setQuotas} available={available} updating={preview.isFetching} /> : null}
        {sources.length ? (
          <div className="space-y-1 rounded-md border p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={value.topUp} onChange={(e) => set({ topUp: e.target.checked })} className="size-4" />
              Top up from all other leads to reach the total
            </label>
            <p className="text-muted-foreground text-xs">
              Everyone in the data sets above is taken first, even if they were messaged recently. The rest of the total comes
              from all other leads, skipping anyone messaged in the days you chose above.
            </p>
            {value.topUp && value.limit === null && showLimit ? (
              <p className="text-xs text-amber-700 dark:text-amber-400">Type how many people in all at the top: top up fills the gap up to that number.</p>
            ) : null}
          </div>
        ) : null}
        <p className="text-muted-foreground text-xs">
          The Lead Source on each contact — which data set they came from. Leave this empty to use every lead;
          pick any and only those are used. GD Personal Lead is everyone with no lead source; WhatsApp enquiries is
          everyone whose lead source is WABA-&lt;number&gt;.
        </p>
      </div>
      </>) : null}

      <AudienceSummary
        preview={preview}
        hasSource
        limit={value.limit}
        onToggleAdvisory={(code, include) => {
          if (code === "recently_contacted") set({ exclude: { includeRecentlyContacted: include } });
          if (code === "already_registered_for_webinar") set({ exclude: { includeAlreadyRegistered: include } });
        }}
      />

      <div className="flex items-center justify-between gap-3 border-t pt-3">
        <p className="text-muted-foreground text-xs">
          Suppressed contacts, deleted contacts and anyone without a mobile number are always left out.
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={onAdvanced}>
          <SlidersHorizontal className="mr-2 size-4" />More options
        </Button>
      </div>
    </div>
  );
}
