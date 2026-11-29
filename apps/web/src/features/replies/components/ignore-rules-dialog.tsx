"use client";

import { ProblemError } from "@/components/problem-error";
import { useState } from "react";
import { EyeOff, Trash2 } from "lucide-react";
import type { IgnoreRuleDto } from "@/lib/api/dto";
import { formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useCreateIgnoreRule, useDeleteIgnoreRule, useIgnoreRules, usePatchIgnoreRule } from "../hooks";

const MATCHES = [
  { value: "exact", label: "is exactly" },
  { value: "contains", label: "contains" },
  { value: "starts_with", label: "starts with" },
] as const;

type Match = (typeof MATCHES)[number]["value"];

export function describeRule(r: IgnoreRuleDto): string {
  const text = r.pattern ? `${MATCHES.find((m) => m.value === r.match)?.label ?? r.match} “${r.pattern}”` : "any reply";
  return r.type ? `${text}, of kind ${r.type}` : text;
}

/** Managing what counts as noise. Rules apply to replies already stored as well as new ones. */
export function IgnoreRulesDialog({ kinds }: { kinds: string[] }) {
  const [open, setOpen] = useState(false);
  const [pattern, setPattern] = useState("");
  const [match, setMatch] = useState<Match>("starts_with");
  const [kind, setKind] = useState("");
  const [note, setNote] = useState("");

  const { data: rules, isPending, isError, error } = useIgnoreRules();
  const create = useCreateIgnoreRule();
  const patch = usePatchIgnoreRule();
  const remove = useDeleteIgnoreRule();

  const canAdd = pattern.trim().length > 0 || kind.length > 0;
  const add = () => {
    if (!canAdd) return;
    create.mutate(
      { pattern: pattern.trim() || null, match, type: kind || null, note: note.trim() || null },
      { onSuccess: () => { setPattern(""); setNote(""); setKind(""); } },
    );
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <EyeOff className="mr-2 size-4" />Ignored replies
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Replies to ignore</DialogTitle>
          <DialogDescription>
            Auto-replies and stray media stop cluttering the report. Nothing is deleted, and a contact who asks to stop is still suppressed.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 rounded-md border p-3">
          <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
            <div className="space-y-1">
              <Label htmlFor="ir-match">The reply</Label>
              <SearchableSelect id="ir-match" options={MATCHES.map((m) => ({ value: m.value, label: m.label }))} value={match} onChange={(v) => setMatch(v as Match)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ir-pattern">Text</Label>
              <Input id="ir-pattern" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="Thank you for your message" />
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
            <div className="space-y-1">
              <Label htmlFor="ir-kind">Only this kind</Label>
              <SearchableSelect
                id="ir-kind"
                options={[{ value: "", label: "Any kind" }, ...kinds.map((k) => ({ value: k, label: k }))]}
                value={kind}
                onChange={setKind}
                placeholder="Any kind"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ir-note">Note</Label>
              <Input id="ir-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why this is noise" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-muted-foreground text-xs">Capital and small letters are treated the same.</p>
            <Button size="sm" onClick={add} disabled={!canAdd || create.isPending}>Add rule</Button>
          </div>
        </div>

        <div className="max-h-72 space-y-2 overflow-y-auto">
          {isPending ? <Skeleton className="h-24 w-full" /> : null}
          {isError ? <ProblemError error={error} title="Couldn't load the rules" /> : null}
          {rules?.length === 0 ? <p className="text-muted-foreground text-sm">No rules yet — every reply is shown.</p> : null}
          {rules?.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-3 rounded-md border p-2">
              <div className="min-w-0">
                <p className="truncate text-sm">{describeRule(r)}</p>
                <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="secondary">{formatCount(r.matched)} hidden</Badge>
                  {r.note ? <span className="truncate">{r.note}</span> : null}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Switch
                  checked={r.isEnabled}
                  aria-label={`Rule ${describeRule(r)} enabled`}
                  onCheckedChange={(on) => patch.mutate({ id: r.id, body: { isEnabled: on } })}
                />
                <Button variant="ghost" size="icon" aria-label={`Remove rule ${describeRule(r)}`} onClick={() => remove.mutate(r.id)}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
