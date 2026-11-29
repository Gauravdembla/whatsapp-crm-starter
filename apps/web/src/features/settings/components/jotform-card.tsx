"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, KeyRound, Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/problem";
import { useHasRole } from "@/components/auth/require-role";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

const FIELDS: { key: string; label: string }[] = [
  { key: "name", label: "Customer name" }, { key: "phone", label: "Mobile" }, { key: "email", label: "Email" }, { key: "amount", label: "Amount" },
  { key: "paidAt", label: "Date and time" }, { key: "source", label: "Payment source" }, { key: "paymentId", label: "Payment id" }, { key: "product", label: "Product" }, { key: "notes", label: "Notes" },
];
const NONE = "none";
type Mapping = Record<string, string | null | undefined>;

/** the owner (19 Oct 2026): payments seen on GPay are recorded through his JotForm form, so they reach the payments sheet as usual. */
export function JotformCard() {
  const qc = useQueryClient();
  const isAdmin = useHasRole(["admin"]);
  const q = useQuery({ queryKey: ["jotform", "settings"], queryFn: () => unwrap(api.GET("/v1/jotform/settings")) });
  const [formId, setFormId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [mapping, setMapping] = useState<Mapping>({});
  useEffect(() => { if (q.data) { setFormId(q.data.formId); setMapping(q.data.mapping); } }, [q.data]);
  const save = useMutation({
    mutationFn: (body: { formId?: string; apiKey?: string; mapping?: Mapping }) => unwrap(api.PUT("/v1/jotform/settings", { body })),
    onSuccess: (s, body) => { qc.setQueryData(["jotform", "settings"], s); setApiKey(""); toast.success(body.apiKey ? "The JotForm API key is saved. It is never shown again." : body.mapping ? "Mapping saved. Record a payment now uses these questions." : "Saved."); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const questions = useMutation({
    mutationFn: () => unwrap(api.GET("/v1/jotform/questions")),
    onSuccess: (r) => { setMapping((m) => (Object.values(m).some(Boolean) ? m : r.suggested)); toast.message(`${r.questions.length} questions read from the form.`); },
  });
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.isError) return <ProblemError error={q.error} title="The JotForm settings couldn't be loaded" />;
  const s = q.data;
  const mapped = FIELDS.filter((f) => mapping[f.key]).length;
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2"><ClipboardList className="size-5 text-indigo-700 dark:text-indigo-400" aria-hidden /><CardTitle>JotForm payment form</CardTitle></div>
        <CardDescription>
          &quot;Record a payment&quot; on a contact&apos;s Payments tab posts to this form through JotForm&apos;s API, so the payment reaches the payments sheet&apos;s Sheet1 exactly as a hand-filled form does.
          The API key (JotForm → Settings → API) is stored encrypted and never shown. {s.hasApiKey ? `A key is saved · ${mapped} of ${FIELDS.length} fields mapped.` : "No key saved yet."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-72 flex-1 space-y-1.5"><Label htmlFor="jf-key">API key {s.hasApiKey ? <span className="text-muted-foreground">(saved; paste a new one to replace it)</span> : null}</Label><Input id="jf-key" type="password" autoComplete="off" value={apiKey} disabled={!isAdmin} placeholder={s.hasApiKey ? "••••••••" : "Paste the JotForm API key"} onChange={(e) => setApiKey(e.target.value)} /></div>
          <Button size="sm" variant="outline" disabled={!isAdmin || apiKey.trim().length < 16 || save.isPending} onClick={() => save.mutate({ apiKey: apiKey.trim() })}>{save.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <KeyRound className="mr-2 size-4" />}Save key</Button>
          <div className="w-52 space-y-1.5"><Label htmlFor="jf-form">Form id</Label><Input id="jf-form" value={formId} disabled={!isAdmin} onChange={(e) => setFormId(e.target.value)} /></div>
          <Button size="sm" variant="outline" disabled={!isAdmin || !/^\d{6,32}$/.test(formId) || formId === s.formId || save.isPending} onClick={() => save.mutate({ formId })}><Save className="mr-2 size-4" />Save</Button>
        </div>
        <div className="space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Which form question each value goes to. Read the questions first; a suggestion is filled in, then correct it and save.</span>
            <Button size="sm" variant="outline" disabled={!s.hasApiKey || questions.isPending} onClick={() => questions.mutate()}>{questions.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}Read the form&apos;s questions</Button>
          </div>
          {questions.isError ? <ProblemError error={questions.error} title="The form's questions couldn't be read" /> : null}
          {questions.data ? (
            <div className="grid gap-2 sm:grid-cols-3">
              {FIELDS.map((f) => (
                <div key={f.key} className="space-y-1"><Label>{f.label}</Label>
                  <Select value={mapping[f.key] ?? NONE} onValueChange={(v) => setMapping((m) => ({ ...m, [f.key]: v === NONE ? null : v }))} disabled={!isAdmin}>
                    <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Not sent</SelectItem>
                      {questions.data.questions.map((x) => <SelectItem key={x.qid} value={x.qid}>{x.text || x.name} <span className="text-muted-foreground">({x.type.replace("control_", "")})</span></SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              ))}
              <div className="flex items-end sm:col-span-3"><Button size="sm" disabled={!isAdmin || save.isPending} onClick={() => save.mutate({ mapping })}>{save.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}Save mapping</Button></div>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
