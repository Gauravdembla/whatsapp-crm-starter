"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { rawFetch, rawGet } from "@/lib/api/client";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

interface Figures { leads: number | null; customers: number | null; payments: number | null; amount: number | null }
interface Display { set: Figures; actual: { leads: number; customers: number; payments: number; amount: number } }
type Key = keyof Figures;

const FIELDS: { key: Key; label: string; rupees?: boolean }[] = [
  { key: "leads", label: "Leads (Overview tile)" },
  { key: "customers", label: "Total paid customers" },
  { key: "payments", label: "Total number of payments collected" },
  { key: "amount", label: "Total amount collected (₹)", rupees: true },
];
const show = (n: number, rupees?: boolean) => `${rupees ? "₹" : ""}${Math.round(n).toLocaleString("en-IN")}`;
const parse = (s: string) => { const t = s.replace(/[,\s₹]/g, ""); return t === "" ? null : Number(t); };

/** Showcase copy only (29 Oct 2026): the three Payments collected figures on the Overview, set by hand. Empty shows the real figure. */
export function ShowcaseFigures() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["payments", "display"], queryFn: () => rawGet<Display>("/v1/payments/display") });
  const [form, setForm] = useState<Record<Key, string>>({ leads: "", customers: "", payments: "", amount: "" });
  useEffect(() => {
    if (q.data) setForm({ leads: q.data.set.leads?.toString() ?? "", customers: q.data.set.customers?.toString() ?? "", payments: q.data.set.payments?.toString() ?? "", amount: q.data.set.amount?.toString() ?? "" });
  }, [q.data]);
  const values = { leads: parse(form.leads), customers: parse(form.customers), payments: parse(form.payments), amount: parse(form.amount) };
  const invalid = Object.values(values).some((v) => v !== null && (!Number.isFinite(v) || v < 0));
  const save = useMutation({
    mutationFn: (body: Figures) => rawFetch("/v1/payments/display", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    onSuccess: () => { toast.success("Saved. The Overview shows these figures now."); void qc.invalidateQueries({ queryKey: ["payments"] }); void qc.invalidateQueries({ queryKey: ["contacts"] }); },
  });
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>Payments collected figures</CardTitle>
        <CardDescription>What the Overview&apos;s Leads and Customers tiles and its Payments collected card show. Leave a box empty to show the real figure. The month, source and programme bars are scaled to match.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {q.isPending ? <Skeleton className="h-40 w-full" /> : q.isError ? <ProblemError error={q.error} title="The figures couldn't be loaded" /> : (
          <>
            {FIELDS.map((f) => (
              <div key={f.key} className="space-y-1.5">
                <Label htmlFor={f.key}>{f.label}</Label>
                <Input id={f.key} inputMode="numeric" placeholder={show(q.data.actual[f.key], f.rupees)} value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
                <p className="text-xs text-muted-foreground">Real figure: {show(q.data.actual[f.key], f.rupees)}</p>
              </div>
            ))}
            {save.isError ? <ProblemError error={save.error} title="The figures couldn't be saved" /> : null}
            {invalid ? <p className="text-sm text-destructive">Use numbers only, 0 or more.</p> : null}
            <div className="flex gap-2">
              <Button disabled={invalid || save.isPending} onClick={() => save.mutate(values)}>{save.isPending ? "Saving…" : "Save"}</Button>
              <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate({ leads: null, customers: null, payments: null, amount: null })}>Show the real figures</Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
