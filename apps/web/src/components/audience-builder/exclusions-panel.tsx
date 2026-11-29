"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useWebinars } from "@/features/webinars/hooks";
import { LeadSourcePicker } from "./lead-source-picker";
import { CampaignPicker } from "./campaign-picker";
import { TagPicker } from "@/features/contacts/components/tag-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AudienceExclude } from "@/features/audience/types";
import { ProblemError } from "@/components/problem-error";

interface Props {
  value: Required<AudienceExclude>;
  onChange: (patch: Partial<AudienceExclude>) => void;
}

const NO_WEBINAR = "__none__";

/**
 * Only the safety rules are absolute. Everything here is the operator's choice, and the two
 * advisory rules (recency, webinar) show their effect in the live summary before anything is sent.
 */
export function ExclusionsPanel({ value, onChange }: Props) {
  const [moreOpen, setMoreOpen] = useState(
    () => value.leadSources.length > 0 || value.tags.length > 0 || value.campaignIds.length > 0,
  );
  const webinars = useWebinars();
  const tags = [...new Set((webinars.data ?? []).map((w) => w.tag).filter((t): t is string => !!t))];
  const cooldown = value.cooldown === true;
  const recencyOn = cooldown || value.recentlyContactedDays !== null;

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="flex items-center gap-3">
          <Switch
            id="ex-recency-on" checked={recencyOn}
            onCheckedChange={(on) => onChange({ recentlyContactedDays: on ? 3 : null, cooldown: false })}
          />
          <Label htmlFor="ex-recency-on" className="font-normal">Watch for people messaged recently</Label>
        </div>
        {recencyOn ? (
          <div className="flex flex-wrap items-center gap-2 pl-11 text-sm">
            <Select value={cooldown ? "cooldown" : "days"} onValueChange={(v) => onChange(v === "cooldown" ? { cooldown: true } : { cooldown: false, recentlyContactedDays: 3 })}>
              <SelectTrigger className="w-44" aria-label="How the window is measured"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="days">In the last</SelectItem>
                <SelectItem value="cooldown">Cooldown rules</SelectItem>
              </SelectContent>
            </Select>
            {cooldown ? (
              <span className="text-muted-foreground">3 days if they read or replied, 10 if delivered but unread, 30 if no sign of life (at most 8 / 4 / 2 sends in 30 days).</span>
            ) : (
              <>
                <Input
                  type="number" min={0} max={365} className="w-20" aria-label="Recency window in days"
                  value={value.recentlyContactedDays ?? 3}
                  onChange={(e) => onChange({ recentlyContactedDays: e.target.value === "" ? 0 : Math.max(0, Number(e.target.value)) })}
                />
                <span className="text-muted-foreground">days.</span>
              </>
            )}
            <Select value={value.includeRecentlyContacted ? "include" : "exclude"} onValueChange={(v) => onChange({ includeRecentlyContacted: v === "include" })}>
              <SelectTrigger className="w-44" aria-label="What to do with recently contacted people"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="exclude">Exclude them</SelectItem>
                <SelectItem value="include">Include them anyway</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <p className="pl-11 text-xs text-muted-foreground">
          Nothing is dropped silently — the summary always says how many fall inside the window.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="ex-webinar">Already registered for</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={value.webinarTag ?? NO_WEBINAR}
            onValueChange={(v) => onChange({ webinarTag: v === NO_WEBINAR ? null : v })}
          >
            <SelectTrigger id="ex-webinar" className="w-full sm:w-80"><SelectValue placeholder="No webinar check" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_WEBINAR}>No webinar check</SelectItem>
              {tags.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              {value.webinarTag && !tags.includes(value.webinarTag) ? <SelectItem value={value.webinarTag}>{value.webinarTag}</SelectItem> : null}
            </SelectContent>
          </Select>
          {value.webinarTag ? (
            <Select value={value.includeAlreadyRegistered ? "include" : "exclude"} onValueChange={(v) => onChange({ includeAlreadyRegistered: v === "include" })}>
              <SelectTrigger className="w-44" aria-label="What to do with people already registered"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="exclude">Exclude them</SelectItem>
                <SelectItem value="include">Include them anyway</SelectItem>
              </SelectContent>
            </Select>
          ) : null}
        </div>
        {webinars.isError ? (
          <div className="space-y-1">
            <p className="text-xs font-medium text-destructive">Webinars couldn&apos;t be loaded, so this check can&apos;t be set. People already registered will not be excluded.</p>
            <ProblemError error={webinars.error} compact />
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">Matches the contact&apos;s Webinar Tag against the webinar you are promoting.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex items-center gap-3">
          <Switch id="ex-customers" checked={value.customers} onCheckedChange={(on) => onChange({ customers: on })} />
          <Label htmlFor="ex-customers" className="font-normal">Exclude customers</Label>
        </div>
        <div className="flex items-center gap-3">
          <Switch id="ex-names" checked={value.nameHasSpecialCharacters} onCheckedChange={(on) => onChange({ nameHasSpecialCharacters: on })} />
          <Label htmlFor="ex-names" className="font-normal">Exclude odd names (anything but letters, spaces and dots)</Label>
        </div>
      </div>

      <div>
        <button type="button" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen}>
          <ChevronDown className={moreOpen ? "size-4" : "size-4 -rotate-90"} aria-hidden /> Subtract specific sources
        </button>
        {moreOpen ? (
          <div className="mt-3 grid gap-4 lg:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Lead sources to leave out</Label>
              <LeadSourcePicker groups id="ex-lead-sources" value={value.leadSources} onChange={(leadSources) => onChange({ leadSources })} />
            </div>
            <div className="space-y-1.5">
              <Label>Campaigns whose recipients to leave out</Label>
              <CampaignPicker value={value.campaignIds} onChange={(campaignIds) => onChange({ campaignIds })} />
            </div>
            <div className="space-y-1.5">
              <Label>Tags to leave out</Label>
              <TagPicker value={value.tags} onChange={(t) => onChange({ tags: t })} allowNew={false} placeholder="Pick tags to exclude" />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
