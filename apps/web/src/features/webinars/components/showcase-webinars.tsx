"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { rawFetch, rawGet } from "@/lib/api/client";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

interface Row { id: string; webinarDate: string; topic: string | null; actual: number; set: number | null }

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const parse = (s: string) => { const t = s.replace(/[,\s]/g, ""); return t === "" ? null : Number(t); };

/** Showcase copy only (29 Oct 2026): each webinar's Registered figure on the Attendance page, set by hand. */
export function ShowcaseWebinars() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["zoom", "display"], queryFn: () => rawGet<{ data: Row[] }>("/v1/zoom/webinars/display") });
  const [form, setForm] = useState<Record<string, string>>({});
  useEffect(() => {
    if (q.data) setForm(Object.fromEntries(q.data.data.map((r) => [r.id, r.set?.toString() ?? ""])));
  }, [q.data]);
  const entries = Object.entries(form).map(([id, v]) => [id, parse(v)] as const);
  const invalid = entries.some(([, v]) => v !== null && (!Number.isInteger(v) || v < 0));
  const save = useMutation({
    mutationFn: (registered: Record<string, number>) => rawFetch("/v1/zoom/webinars/display", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ registered }) }),
    onSuccess: () => { toast.success("Saved. The Attendance page shows these figures now."); void qc.invalidateQueries({ queryKey: ["zoom"] }); },
  });
  const submit = () => save.mutate(Object.fromEntries(entries.filter((e): e is readonly [string, number] => e[1] !== null)));
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>Webinar registrations</CardTitle>
        <CardDescription>Registered on the Webinars → Attendance page. Attended, 60+ minutes, paid and the data-set rows grow in step; show-up % and minutes stay. Leave a box empty to show the real figure.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {q.isPending ? <Skeleton className="h-40 w-full" /> : q.isError ? <ProblemError error={q.error} title="The webinars couldn't be loaded" /> : (
          <>
            <div className="max-h-[28rem] space-y-2 overflow-y-auto pr-1">
              {q.data.data.map((r) => (
                <div key={r.id} className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{day(r.webinarDate)}</p>
                    <p className="text-muted-foreground truncate text-xs">{r.topic} · real {r.actual.toLocaleString("en-IN")}</p>
                  </div>
                  <Input className="w-32" inputMode="numeric" aria-label={`Registered on ${day(r.webinarDate)}`} placeholder={r.actual.toLocaleString("en-IN")}
                    value={form[r.id] ?? ""} onChange={(e) => setForm({ ...form, [r.id]: e.target.value })} />
                </div>
              ))}
            </div>
            {save.isError ? <ProblemError error={save.error} title="The figures couldn't be saved" /> : null}
            {invalid ? <p className="text-destructive text-sm">Use whole numbers only, 0 or more.</p> : null}
            <div className="flex gap-2">
              <Button disabled={invalid || save.isPending} onClick={submit}>{save.isPending ? "Saving…" : "Save"}</Button>
              <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate({})}>Show the real figures</Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
