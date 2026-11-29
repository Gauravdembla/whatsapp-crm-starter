"use client";

import { CONTACT_LIFECYCLES } from "@aoe/shared";
import type { ContactLifecycle, ImportOptions } from "@/lib/api/dto";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { LIFECYCLE_LABEL } from "@/features/contacts/components/lifecycle-badge";
import { TagPicker } from "@/features/contacts/components/tag-picker";

export const DEFAULT_OPTIONS: ImportOptions = { lifecycle: "lead", onConflict: "update", matchBy: ["phone", "email"], tags: [], defaultCountry: "IN", skipSuppressed: true, skipCustomers: false, skipNameSpecialChars: false, cleanerRules: false };
/** A sheet import adds people and leaves everyone already in the CRM alone (the owner, 27 Sep). */
export const SHEET_DEFAULT_OPTIONS: ImportOptions = { ...DEFAULT_OPTIONS, onConflict: "skip", skipCustomers: true, skipNameSpecialChars: true };

export const CONFLICT: { value: ImportOptions["onConflict"]; label: string; help: string }[] = [
  { value: "update", label: "Update existing", help: "Merge the row into the matching contact." },
  { value: "skip", label: "Skip existing", help: "Leave matching contacts untouched." },
  { value: "error", label: "Report as error", help: "Count matches as row errors." },
];

export function OptionsStep({ value, onChange }: { value: ImportOptions; onChange: (next: ImportOptions) => void }) {
  const toggleMatch = (m: "phone" | "email", on: boolean) => {
    const next = on ? [...new Set([...value.matchBy, m])] : value.matchBy.filter((x) => x !== m);
    if (next.length) onChange({ ...value, matchBy: next });
  };
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor="imp-lifecycle">Lifecycle for new contacts</Label>
        <Select value={value.lifecycle} onValueChange={(v) => onChange({ ...value, lifecycle: v as ContactLifecycle })}>
          <SelectTrigger id="imp-lifecycle" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CONTACT_LIFECYCLES.map((l) => (
              <SelectItem key={l} value={l}>
                {LIFECYCLE_LABEL[l]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">A mapped Lifecycle column overrides this per row.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="imp-conflict">When a contact already exists</Label>
        <Select value={value.onConflict} onValueChange={(v) => onChange({ ...value, onConflict: v as ImportOptions["onConflict"] })}>
          <SelectTrigger id="imp-conflict" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CONFLICT.map((c) => (
              <SelectItem key={c.value} value={c.value}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{CONFLICT.find((c) => c.value === value.onConflict)?.help}</p>
      </div>
      <div className="space-y-2">
        <Label>Match existing contacts by</Label>
        <div className="flex gap-4">
          {(["phone", "email"] as const).map((m) => (
            <Label key={m} className="flex items-center gap-2 font-normal capitalize">
              <Checkbox checked={value.matchBy.includes(m)} onCheckedChange={(v) => toggleMatch(m, Boolean(v))} /> {m}
            </Label>
          ))}
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="imp-skip-suppressed">Skip suppressed numbers and emails</Label>
        <div className="flex items-center gap-2">
          <Switch id="imp-skip-suppressed" checked={value.skipSuppressed} onCheckedChange={(on) => onChange({ ...value, skipSuppressed: on })} />
          <span className="text-sm text-muted-foreground">{value.skipSuppressed ? "Rows on the suppression list are skipped" : "Suppressed rows are imported (still not messaged)"}</span>
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="imp-skip-customers">Skip customers</Label>
        <div className="flex items-center gap-2">
          <Switch id="imp-skip-customers" checked={value.skipCustomers} onCheckedChange={(on) => onChange({ ...value, skipCustomers: on })} />
          <span className="text-sm text-muted-foreground">{value.skipCustomers ? "A row that matches a customer is set aside; the customer is never changed" : "A row that matches a customer follows the rule above"}</span>
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="imp-skip-special">Skip names with special characters</Label>
        <div className="flex items-center gap-2">
          <Switch id="imp-skip-special" checked={value.skipNameSpecialChars} onCheckedChange={(on) => onChange({ ...value, skipNameSpecialChars: on })} />
          <span className="text-sm text-muted-foreground">{value.skipNameSpecialChars ? "A name with anything but letters, spaces and periods is set aside (e.g. Jane2, Jane-Doe)" : "Every name is imported as written"}</span>
        </div>
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label>Tags to apply to every imported row</Label>
        <TagPicker value={value.tags} onChange={(tags) => onChange({ ...value, tags })} placeholder="Optional tags" />
      </div>
    </div>
  );
}
