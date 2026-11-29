"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, ChevronDown, Copy, KeyRound, Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { useHasRole } from "@/components/auth/require-role";
import { ProblemError } from "@/components/problem-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

const KEY = ["waba-notices"];

const script = (url: string) => `// Google Apps Script, in the Gmail account that receives Meta's notices. Trigger: time-driven, every 10 minutes.
const CRM_URL = '${url}';
const TOKEN = 'paste the token from the CRM here';

function pushMetaNotices() {
  const label = GmailApp.getUserLabelByName('crm-marked') || GmailApp.createLabel('crm-marked');
  const threads = GmailApp.search('from:notification@facebookmail.com subject:"WhatsApp Business account" newer_than:3d -label:crm-marked');
  for (const t of threads) {
    for (const m of t.getMessages()) {
      const res = UrlFetchApp.fetch(CRM_URL, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'X-Notice-Token': TOKEN },
        payload: JSON.stringify({ subject: m.getSubject(), text: m.getPlainBody(), receivedAt: m.getDate().toISOString(), messageId: m.getId() }) });
      if (res.getResponseCode() >= 300) throw new Error('CRM answered ' + res.getResponseCode() + ': ' + res.getContentText());
    }
    t.addLabel(label);
  }
}`;

/** the owner (20 Oct 2026): a Meta "violating policy" email blocks the named number and every number sharing its WABA, by itself. */
export function MetaNoticesCard() {
  const qc = useQueryClient();
  const isAdmin = useHasRole(["admin"]);
  const canApply = useHasRole(["admin", "manager"]);
  const q = useQuery({ queryKey: KEY, queryFn: () => unwrap(api.GET("/v1/waba-notices")) });
  const [text, setText] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const apply = useMutation({
    mutationFn: () => unwrap(api.POST("/v1/waba-notices/apply", { body: { text, subject: null } })),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: KEY });
      if (!r.parsed) toast.error("No Meta notice found in that text. Paste the email body, from \"Account activity issue\" onward.");
      else { toast.success(`${r.parsed} ${r.parsed === 1 ? "notice" : "notices"} read · ${r.numbersMarked.length} ${r.numbersMarked.length === 1 ? "number" : "numbers"} now never suggested${r.rulesAdded < r.numbersMarked.length ? " (some were blocked already)" : ""}.`); setText(""); }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const clear = useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/v1/waba-notices/{id}/clear", { params: { path: { id } } })),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: KEY }); toast.success(`${r.released.length} ${r.released.length === 1 ? "number" : "numbers"} allowed again${r.kept.length ? `; ${r.kept.length} still blocked by another notice` : ""}.`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const makeToken = useMutation({
    mutationFn: () => unwrap(api.POST("/v1/waba-notices/webhook-token")),
    onSuccess: (r) => { setToken(r.token); void qc.invalidateQueries({ queryKey: KEY }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.isError) return <ProblemError error={q.error} title="The Meta notices couldn't be loaded" />;
  const d = q.data;
  const active = d.data.filter((n) => !n.clearedAt);
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2"><Ban className="size-5 text-rose-700 dark:text-rose-400" aria-hidden /><CardTitle>Meta notices: do not use</CardTitle></div>
        <CardDescription>
          A &quot;Your WhatsApp Business account is violating policy&quot; email names one account. Its number, every number that shares its WABA in the sheet, and any number under the WABA id Meta quotes are never suggested again, and the WABA numbers table shows why.
          {d.active ? ` ${d.active} ${d.active === 1 ? "notice is" : "notices are"} in force.` : " Nothing blocked by a notice yet."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {canApply ? (
          <div className="space-y-2">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="Paste the Meta email here (one notice or a forward of many), then press Block the numbers it names." />
            <div className="flex justify-end"><Button size="sm" disabled={text.trim().length < 20 || apply.isPending} onClick={() => apply.mutate()}>{apply.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Ban className="mr-2 size-4" />}Block the numbers it names</Button></div>
          </div>
        ) : null}
        {active.length ? (
          <div className="rounded-lg border">
            <Table>
              <TableHeader><TableRow><TableHead>Received</TableHead><TableHead>Account named</TableHead><TableHead>Numbers blocked</TableHead><TableHead>Via</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {active.map((n) => (
                  <TableRow key={n.id}>
                    <TableCell className="whitespace-nowrap">{formatDateTime(n.receivedAt)}</TableCell>
                    <TableCell><span className="font-mono text-xs">{n.accountName}</span>{n.metaWabaId ? <span className="text-muted-foreground block text-xs">WABA {n.metaWabaId}</span> : null}<Badge variant="outline" className="mt-1 text-xs">{n.kind === "spam" ? "sending spam" : "review confirmed"}</Badge></TableCell>
                    <TableCell className="font-mono text-xs">{n.numbersMarked.join(", ") || "—"}</TableCell>
                    <TableCell className="text-muted-foreground text-xs">{n.source}</TableCell>
                    <TableCell className="text-right">{isAdmin ? <Button variant="ghost" size="sm" disabled={clear.isPending} onClick={() => clear.mutate(n.id)}><Undo2 className="mr-1 size-3.5" />Allow again</Button> : null}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : null}
        <div className="space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span><strong>Automatic from Gmail.</strong> A small script in the mailbox that gets Meta&apos;s emails posts each one to the CRM. {d.webhook.configured ? "A token exists." : "No token yet."}</span>
            {isAdmin ? <Button size="sm" variant="outline" disabled={makeToken.isPending} onClick={() => makeToken.mutate()}>{makeToken.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <KeyRound className="mr-2 size-4" />}{d.webhook.configured ? "Make a new token" : "Make a token"}</Button> : null}
          </div>
          {token ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md bg-amber-50 p-2 text-xs dark:bg-amber-500/10">
              <span>Copy it now; it is not shown again:</span><code className="font-mono">{token}</code>
              <Button size="sm" variant="ghost" className="h-7" onClick={() => { void navigator.clipboard.writeText(token); toast.success("Token copied"); }}><Copy className="mr-1 size-3.5" />Copy</Button>
            </div>
          ) : null}
          <Collapsible>
            <CollapsibleTrigger asChild><Button variant="ghost" size="sm" className="h-7 px-2 text-xs"><ChevronDown className="mr-1 size-3.5" />The Gmail script (Apps Script)</Button></CollapsibleTrigger>
            <CollapsibleContent>
              <p className="text-muted-foreground mb-1 text-xs">In Gmail&apos;s account: script.google.com → New project → paste → put the token in → Triggers → pushMetaNotices, time-driven, every 10 minutes. Processed emails get the label crm-marked.</p>
              <pre className="max-h-72 overflow-auto rounded-md bg-muted p-2 text-xs">{script(d.webhook.url)}</pre>
            </CollapsibleContent>
          </Collapsible>
        </div>
      </CardContent>
    </Card>
  );
}
