"use client";

import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import type { BulkSuppressionResponse } from "@/lib/api/dto";
import { formatCount } from "@/components/stat-tile";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useBulkSuppress } from "../hooks";

const MAX = 1000;

/** One phone or email per line (commas work too); classified client-side, normalised by the API. */
export function parseEntries(text: string): { phone?: string; email?: string }[] {
  const out: { phone?: string; email?: string }[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\n,;]+/)) {
    const s = raw.trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    if (s.includes("@")) out.push({ email: s });
    else if (/\d{6,}/.test(s.replace(/\D/g, ""))) out.push({ phone: s });
  }
  return out;
}

/** Pasted lines that are neither an email nor a phone number, which `parseEntries` drops. */
export function unreadableLines(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter((s) => s && !s.includes("@") && !/\d{6,}/.test(s.replace(/\D/g, "")));
}

export function BulkSuppressionDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const bulk = useBulkSuppress();
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<BulkSuppressionResponse | null>(null);
  const entries = useMemo(() => parseEntries(text), [text]);
  const ignored = useMemo(() => unreadableLines(text), [text]);
  const close = (o: boolean) => {
    if (!o) {
      setText("");
      setReason("");
      setResult(null);
      bulk.reset();
    }
    onOpenChange(o);
  };
  const submit = async () => {
    try {
      setResult(await bulk.mutateAsync({ entries: entries.slice(0, MAX), reason: reason.trim() || undefined, source: "dashboard" }));
    } catch {
      /* ProblemError */
    }
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Bulk suppress</DialogTitle>
          <DialogDescription>Paste phones or emails, one per line. Up to {formatCount(MAX)} per batch.</DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Added" value={result.added} />
            <Stat label="Already listed" value={result.alreadySuppressed} />
            <Stat label="Invalid" value={result.invalid} />
            <Stat label="Contacts matched" value={result.matchedContacts} />
          </div>
        ) : (
          <>
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} placeholder={"919876543210\nsomeone@gmail.com"} aria-label="Phones or emails" className="font-mono text-sm" />
            <p className="text-xs text-muted-foreground">
              {formatCount(entries.length)} entr{entries.length === 1 ? "y" : "ies"} detected{entries.length > MAX ? ` — only the first ${formatCount(MAX)} are sent` : ""}.
            </p>
            {ignored.length ? (
              <p className="text-xs text-destructive">
                {formatCount(ignored.length)} line{ignored.length === 1 ? " is" : "s are"} not a phone number or email and will be left out: {ignored.slice(0, 3).map((s) => `“${s}”`).join(", ")}
                {ignored.length > 3 ? "…" : ""}
              </p>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="bulk-sup-reason">Reason (optional)</Label>
              <Input id="bulk-sup-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          </>
        )}
        {bulk.isError ? <ProblemError error={bulk.error} compact /> : null}
        <DialogFooter>
          {result ? (
            <Button onClick={() => close(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button onClick={submit} disabled={!entries.length || bulk.isPending}>
                {bulk.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Suppress {entries.length ? formatCount(Math.min(entries.length, MAX)) : ""}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border p-3 text-center">
      <p className="text-xl font-semibold tabular-nums">{formatCount(value)}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}
