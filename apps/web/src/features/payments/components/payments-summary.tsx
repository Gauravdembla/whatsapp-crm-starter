"use client";

import { useQuery } from "@tanstack/react-query";
import { IndianRupee } from "lucide-react";
import { rawGet } from "@/lib/api/client";
import { ProblemError } from "@/components/problem-error";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

interface Slice { name: string; payments: number; amount: number }
interface Summary { amount: number; payments: number; customers: number; bySource: Slice[]; byProgramme: Slice[]; byMonth: { month: string; payments: number; amount: number }[] }

const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const count = (n: number) => n.toLocaleString("en-IN");
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });

function Bars({ title, rows, label }: { title: string; rows: Slice[]; label: (s: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.amount));
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      <ul className="space-y-2.5">
        {rows.map((r) => (
          <li key={r.name} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate">{label(r.name)}</span>
              <span className="shrink-0 tabular-nums font-medium">{rupees(r.amount)}</span>
            </div>
            <div className="h-1.5 rounded-full bg-muted">
              <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(r.amount / max) * 100}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">{count(r.payments)} payments</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Money collected for the Overview (the owner, 29 Oct 2026): the total, then by month and programme (no payment sources: the owner, 29 Oct 2026). */
export function PaymentsSummaryCard() {
  const q = useQuery({ queryKey: ["payments", "summary"], queryFn: () => rawGet<Summary>("/v1/payments/summary"), staleTime: 60_000 });
  const maxMonth = Math.max(1, ...(q.data?.byMonth.map((m) => m.amount) ?? [1]));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><IndianRupee className="size-4" /> Payments collected</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {q.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : q.isError ? (
          <ProblemError error={q.error} title="Payments couldn't be loaded" />
        ) : (
          <>
            <div>
              <p className="text-4xl font-semibold tabular-nums tracking-tight">{rupees(q.data.amount)}</p>
              <p className="mt-1 text-sm text-muted-foreground">collected till today · {count(q.data.payments)} payments from {count(q.data.customers)} customers</p>
            </div>
            {q.data.byMonth.length ? (
              <div className="space-y-2">
                <h3 className="text-sm font-medium text-muted-foreground">By month</h3>
                <div className="flex h-32 items-end gap-1.5">
                  {q.data.byMonth.map((m) => (
                    <div key={m.month} className="flex flex-1 flex-col items-center gap-1" title={`${monthLabel(m.month)}: ${rupees(m.amount)} · ${count(m.payments)} payments`}>
                      <div className="w-full rounded-t bg-primary/80" style={{ height: `${Math.max(2, (m.amount / maxMonth) * 100)}%` }} />
                      <span className="text-[10px] text-muted-foreground">{monthLabel(m.month)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <Bars title="By programme" rows={q.data.byProgramme} label={(s) => s} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
