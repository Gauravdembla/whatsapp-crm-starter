"use client";

import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDeleteRule, useRules, type Rule } from "../hooks";
import { BlockNumberForm } from "./block-number-form";

const day = (d: string) => new Date(`${d}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

const describe = (r: Rule) => {
  if (r.action === "never" && r.until) return `${r.kind === "data" ? "Don't suggest" : "Don't use"} ${r.label} until ${day(r.until)}`;
  if (r.action === "never") return r.kind === "data" ? `Never suggest ${r.label}` : `Never use ${r.label}`;
  if (r.action === "always") return `Always use ${r.label}${r.value ? ` (${formatCount(r.value)})` : ""}`;
  if (r.action === "max") return `Never more than ${formatCount(r.value ?? 0)} from ${r.label}`;
  return `${r.value} batches on ${r.label}`;
};

/** the owner's standing feedback. Every suggestion follows these; a row a rule changed says so. */
export function RulesPanel() {
  const rules = useRules();
  const remove = useDeleteRule();
  if (rules.isPending) return <Skeleton className="h-24 w-full" />;
  if (rules.isError) return <ProblemError error={rules.error} />;
  const list = rules.data.data;
  return (
    <div className="space-y-3">
      <BlockNumberForm />
      {!list.length ? <p className="text-muted-foreground text-sm">No rules yet. Block a number above, or use the ⋯ menu on any data set or number; the next suggestion follows it.</p> : null}
      <ul className="divide-y rounded-md border">
      {list.map((r) => (
        <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">
            {describe(r)}
            {r.note ? <span className="text-muted-foreground block text-xs">{r.note}</span> : null}
          </span>
          <Button variant="ghost" size="sm" disabled={remove.isPending} aria-label={`Remove rule: ${describe(r)}`}
            onClick={() => remove.mutate(r.id, { onSuccess: () => toast.success("Rule removed"), onError: (e) => toast.error(errorMessage(e)) })}>
            {remove.isPending && remove.variables === r.id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
          </Button>
        </li>
      ))}
      </ul>
    </div>
  );
}
