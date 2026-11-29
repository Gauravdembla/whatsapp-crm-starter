"use client";

import { useCallback, useMemo, useState } from "react";
import { ArrowLeft, ClipboardList, Filter, Layers, Sparkles, Tag, Users } from "lucide-react";
import { useAudiencePreview } from "@/features/audience/hooks";
import { ALL_LEADS, SOURCE_KEYS, SOURCE_LABELS, activeSources, hasSource, isSourceActive, type SourceKey } from "@/features/audience/state";
import type { AudienceDefinition, AudienceExclude, AudienceInclude, AudienceOrder } from "@/features/audience/types";
import { useFieldCatalogue, useTags } from "@/features/contacts/reference";
import { FilterBuilder } from "@/components/filter-builder";
import { emptyFilter, toApiFilter, type FilterGroup } from "@/features/contacts/filter-dsl";
import { TagPicker } from "@/features/contacts/components/tag-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { LeadSourcePicker } from "./lead-source-picker";
import { SimpleAudience, isSimpleAudience } from "./simple-audience";
import { BatchPicker, CampaignPicker } from "./campaign-picker";
import { ExclusionsPanel } from "./exclusions-panel";
import { AudienceSummary } from "./audience-summary";
import { ProblemError } from "@/components/problem-error";

const SOURCE_ICONS: Record<SourceKey, typeof Layers> = {
  allFresh: Sparkles, leadSources: Users, campaignIds: ClipboardList, batchLabels: Layers, tags: Tag, filter: Filter,
};
const SOURCE_HINTS: Record<SourceKey, string> = {
  allFresh: "Never messaged",
  leadSources: "Where they came from",
  campaignIds: "People a campaign reached",
  batchLabels: "Members of a past batch",
  tags: "Gold / Diamond members",
  filter: "Anything else",
};

interface Props {
  value: Required<AudienceDefinition>;
  onChange: (next: Required<AudienceDefinition>) => void;
  /** Off in the batch dialog, where the run's size is the batch maths instead. */
  showLimit?: boolean;
  className?: string;
}

/**
 * The audience builder. It opens on the simple daily-send screen and steps up to the full
 * composer on request — or straight away when the audience says more than the simple screen can.
 */
export function AudienceBuilder({ value, onChange, showLimit = true, className }: Props) {
  const [advanced, setAdvanced] = useState(() => !isSimpleAudience(value));
  return advanced ? (
    <AdvancedAudience value={value} onChange={onChange} showLimit={showLimit} className={className} onSimple={() => setAdvanced(false)} />
  ) : (
    <SimpleAudience value={value} onChange={onChange} showLimit={showLimit} className={className} onAdvanced={() => setAdvanced(true)} />
  );
}

/** OR-ed sources on top, exclusions below, and a live summary that turns every advisory into a sentence. */
function AdvancedAudience({ value, onChange, showLimit = true, className, onSimple }: Props & { onSimple: () => void }) {
  // The simple screen says "every lead" with a filter, so show that as an open source here.
  const [open, setOpen] = useState<SourceKey[]>(() => {
    const active = activeSources(value.include);
    return JSON.stringify(value.include.filter) === JSON.stringify(ALL_LEADS) && !active.includes("filter") ? [...active, "filter"] : active;
  });
  const fieldCatalogue = useFieldCatalogue();
  const { catalogue } = fieldCatalogue;
  const tags = useTags();
  const tagOptions = useMemo(() => (tags.data ?? []).map((t) => ({ value: t.name, label: t.name, color: t.color })), [tags.data]);
  const [filterDraft, setFilterDraft] = useState<FilterGroup>(emptyFilter);

  const setInclude = useCallback((patch: Partial<AudienceInclude>) => onChange({ ...value, include: { ...value.include, ...patch } }), [onChange, value]);
  const setExclude = useCallback((patch: Partial<AudienceExclude>) => onChange({ ...value, exclude: { ...value.exclude, ...patch } }), [onChange, value]);

  const preview = useAudiencePreview(value);
  const ready = hasSource(value);

  const toggleSource = (key: SourceKey) => {
    const on = open.includes(key) || isSourceActive(value.include, key);
    if (!on) {
      setOpen((o) => [...o, key]);
      if (key === "allFresh") setInclude({ allFresh: true });
      return;
    }
    setOpen((o) => o.filter((k) => k !== key));
    if (key === "allFresh") setInclude({ allFresh: false });
    else if (key === "filter") setInclude({ filter: null });
    else setInclude({ [key]: [] } as Partial<AudienceInclude>);
  };

  const onFilterChange = (f: FilterGroup) => {
    setFilterDraft(f);
    const api = toApiFilter(f);
    setInclude({ filter: api ? { where: api } : null });
  };

  const toggleAdvisory = (code: string, include: boolean) => {
    if (code === "recently_contacted") setExclude({ includeRecentlyContacted: include });
    if (code === "already_registered_for_webinar") setExclude({ includeAlreadyRegistered: include });
  };

  return (
    <div className={cn("space-y-6", className)}>
      <div className="flex justify-end">
        <Button type="button" variant="ghost" size="sm" onClick={onSimple} disabled={!isSimpleAudience(value)}>
          <ArrowLeft className="mr-2 size-4" />
          {isSimpleAudience(value) ? "Back to the simple view" : "Simple view fits fewer options than this"}
        </Button>
      </div>

      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-medium">Who to include</h3>
          <p className="text-xs text-muted-foreground">Turn on as many as you like — anyone matching <strong>any</strong> of them is in.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {SOURCE_KEYS.map((key) => {
            const Icon = SOURCE_ICONS[key];
            const on = open.includes(key) || isSourceActive(value.include, key);
            const count = key === "allFresh" || key === "filter" ? 0 : (value.include[key] ?? []).length;
            return (
              <button
                key={key} type="button" onClick={() => toggleSource(key)} aria-pressed={on}
                className={cn("flex items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-accent/40", on && "border-primary bg-accent/40 ring-1 ring-primary")}
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{SOURCE_LABELS[key]}{count ? ` (${count})` : ""}</span>
                  <span className="block text-xs text-muted-foreground">{SOURCE_HINTS[key]}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="space-y-4">
          {open.includes("leadSources") ? (
            <Panel title="Lead sources" hint="Matches the contact’s lead source or primary lead source.">
              <LeadSourcePicker groups value={value.include.leadSources ?? []} onChange={(leadSources) => setInclude({ leadSources })} />
            </Panel>
          ) : null}
          {open.includes("campaignIds") ? (
            <Panel title="Past campaigns" hint="Everyone a campaign was sent to. Messaging them again is intentional and is recorded as a new use.">
              <CampaignPicker value={value.include.campaignIds ?? []} onChange={(campaignIds) => setInclude({ campaignIds })} />
            </Panel>
          ) : null}
          {open.includes("batchLabels") ? (
            <Panel title="Batches" hint="Members of a batch from an earlier run.">
              <BatchPicker value={value.include.batchLabels ?? []} onChange={(batchLabels) => setInclude({ batchLabels })} />
            </Panel>
          ) : null}
          {open.includes("tags") ? (
            <Panel title="Tags">
              <TagPicker value={value.include.tags ?? []} onChange={(t) => setInclude({ tags: t })} allowNew={false} placeholder="Pick tags to include" />
            </Panel>
          ) : null}
          {open.includes("filter") ? (
            <Panel title="Advanced filter" hint="The same conditions as the Contacts filter.">
              {fieldCatalogue.isError ? <ProblemError error={fieldCatalogue.error} title="Custom fields couldn't be loaded, so they can't be filtered on" /> : null}
              {tags.isError ? <ProblemError error={tags.error} title="Tags couldn't be loaded, so the Tags condition has nothing to pick" /> : null}
              <FilterBuilder value={filterDraft} onChange={onFilterChange} catalogue={catalogue} tagOptions={tagOptions} />
            </Panel>
          ) : null}
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-medium">Who to leave out</h3>
          <p className="text-xs text-muted-foreground">
            Suppressed and deleted contacts, and anyone without a valid mobile, are always removed — that is a safety rule, not a setting.
          </p>
        </div>
        <div className="rounded-lg border p-4">
          <ExclusionsPanel value={value.exclude as Required<AudienceExclude>} onChange={setExclude} />
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        {showLimit ? (
          <div className="space-y-1.5">
            <Label htmlFor="aud-limit">How many at most</Label>
            <Input
              id="aud-limit" type="number" min={1} placeholder="No limit"
              value={value.limit ?? ""}
              onChange={(e) => onChange({ ...value, limit: e.target.value === "" ? null : Math.max(1, Number(e.target.value)) })}
            />
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="aud-order">Pick them</Label>
          <Select value={value.order ?? "oldest_first"} onValueChange={(v) => onChange({ ...value, order: v as AudienceOrder })}>
            <SelectTrigger id="aud-order" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="oldest_first">Oldest contacts first</SelectItem>
              <SelectItem value="newest_first">Newest contacts first</SelectItem>
              <SelectItem value="random">At random</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </section>

      <AudienceSummary preview={preview} hasSource={ready} limit={value.limit ?? null} onToggleAdvisory={toggleAdvisory} />
    </div>
  );
}

function Panel({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border p-4">
      <p className="text-sm font-medium">{title}</p>
      {hint ? <p className="mt-0.5 mb-3 text-xs text-muted-foreground">{hint}</p> : <div className="mb-3" />}
      {children}
    </div>
  );
}
