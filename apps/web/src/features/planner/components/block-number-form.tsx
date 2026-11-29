"use client";

import { useState } from "react";
import { Ban, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useSaveRule } from "../hooks";
import { AFTER_REST_BATCHES, REST_MONTHS, monthsAhead } from "../rest";

type Mode = "never" | "rest";
const splitNumbers = (text: string) => [...new Set(text.split(/[\s,;]+/).map((t) => t.replace(/[^\d+]/g, "")).filter((t) => t.replace(/\D/g, "").length >= 10))];

/** the owner (16 Oct 2026): a number blocked by Meta must be taken out by typing it, without hunting for it in a plan. */
export function BlockNumberForm() {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<Mode>("never");
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState<string[]>([]);
  const rule = useSaveRule();
  const numbers = splitNumbers(text);
  const submit = async () => {
    const bad: string[] = [];
    let saved = 0;
    for (const n of numbers) {
      try {
        if (mode === "rest") {
          await rule.mutateAsync({ kind: "waba", target: n, action: "never", until: monthsAhead(REST_MONTHS), note: note || "Spam strike: resting" });
          await rule.mutateAsync({ kind: "waba", target: n, action: "batches", value: AFTER_REST_BATCHES, note: "After its spam-strike rest: 2 batches at most" });
        } else {
          await rule.mutateAsync({ kind: "waba", target: n, action: "never", note: note || null });
        }
        saved++;
      } catch (e) { bad.push(`${n}: ${errorMessage(e)}`); }
    }
    setFailed(bad);
    if (saved) toast.success(`${saved} ${saved === 1 ? "number" : "numbers"} blocked. Every suggestion from now on leaves ${saved === 1 ? "it" : "them"} out.`);
    if (!bad.length) setText("");
  };
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm">
      <Label htmlFor="block-numbers">Block WABA numbers</Label>
      <Textarea id="block-numbers" value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="One or more numbers, e.g. 917370395591 917036614055" />
      <div className="flex flex-wrap items-end gap-2">
        <Select value={mode} onValueChange={(v) => setMode(v as Mode)}>
          <SelectTrigger className="h-8 w-72" aria-label="How long"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="never">Never use again</SelectItem>
            <SelectItem value="rest">Rest {REST_MONTHS} months, then {AFTER_REST_BATCHES} batches at most</SelectItem>
          </SelectContent>
        </Select>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why (optional)" aria-label="Why" className="border-input bg-background h-8 min-w-48 flex-1 rounded-md border px-2 text-sm" />
        <Button size="sm" disabled={!numbers.length || rule.isPending} onClick={() => void submit()}>
          {rule.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Ban className="mr-2 size-4" />}Block {numbers.length || ""} {numbers.length === 1 ? "number" : "numbers"}
        </Button>
      </div>
      {failed.length ? <ul className="text-destructive text-xs">{failed.map((f) => <li key={f}>{f}</li>)}</ul> : null}
    </div>
  );
}
