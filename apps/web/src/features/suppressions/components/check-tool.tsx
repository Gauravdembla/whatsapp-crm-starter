"use client";

import Link from "next/link";
import { useState } from "react";
import { Loader2, ShieldCheck, ShieldX } from "lucide-react";
import { formatDateTime } from "@/lib/format/date";
import { formatPhone } from "@/lib/format/phone";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCheckSuppression } from "../hooks";
import { SOURCE_LABEL } from "./suppression-page";

/** Answers "is this phone or email suppressed?" without adding anything. */
export function CheckTool({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState<{ phone?: string; email?: string } | null>(null);
  const check = useCheckSuppression(query ?? {}, query !== null);
  const run = (e: React.FormEvent) => {
    e.preventDefault();
    const s = input.trim();
    if (!s) return;
    setQuery(s.includes("@") ? { email: s } : { phone: s });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Check a phone or email</DialogTitle>
          <DialogDescription>Looks up the suppression list; nothing is changed.</DialogDescription>
        </DialogHeader>
        <form onSubmit={run} className="flex gap-2">
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Phone or email" aria-label="Phone or email" autoFocus />
          <Button type="submit" disabled={!input.trim() || check.isFetching}>
            {check.isFetching ? <Loader2 className="size-4 animate-spin" /> : null} Check
          </Button>
        </form>
        {check.isError ? <ProblemError error={check.error} compact /> : null}
        {check.data ? (
          <div className="rounded-lg border p-3 text-sm">
            {check.data.suppressed ? (
              <p className="inline-flex items-center gap-1.5 font-medium text-destructive">
                <ShieldX className="size-4" /> Suppressed
              </p>
            ) : (
              <p className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="size-4" /> Not suppressed
              </p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              Checked as: {check.data.phone ? formatPhone(check.data.phone) : check.data.email ?? "—"}
            </p>
            {check.data.matches.length ? (
              <ul className="mt-2 space-y-1 text-xs">
                {check.data.matches.map((m) => (
                  <li key={m.id} className="flex flex-wrap justify-between gap-2">
                    <span>
                      {m.reason ?? "No reason"} · {SOURCE_LABEL[m.source] ?? m.source}
                      {m.contact ? (
                        <>
                          {" "}
                          ·{" "}
                          <Link href={`/contacts/${m.contact.id}`} className="underline">
                            {m.contact.name ?? "contact"}
                          </Link>
                        </>
                      ) : null}
                    </span>
                    <span className="text-muted-foreground">{formatDateTime(m.createdAt)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
