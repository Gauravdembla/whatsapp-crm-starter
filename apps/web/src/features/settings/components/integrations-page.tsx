"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Cable, CheckCircle2, FlaskConical, KeyRound, Loader2, Save, Sheet as SheetIcon } from "lucide-react";
import { toast } from "sonner";
import type { GoogleSheetsTest } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { useGoogleSheetsSettings, useSaveGoogleSheets, useTestGoogleSheets } from "@/features/settings/hooks";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { SheetSyncCard } from "./sheet-sync-card";
import { TmcCard } from "./tmc-card";
import { TmcDeleteCard } from "./tmc-delete-card";
import { JotformCard } from "./jotform-card";

const schema = z.object({
  clientEmail: z.email("Enter the service-account email"),
  spreadsheetId: z.string().trim().min(1, "Spreadsheet ID is required").max(200),
  privateKey: z.string().refine((k) => !k.trim() || /-----BEGIN (RSA )?PRIVATE KEY-----/.test(k), "Paste the full PEM private key from the service-account JSON"),
});
type Values = z.infer<typeof schema>;

function GoogleSheetsCard() {
  const q = useGoogleSheetsSettings();
  const save = useSaveGoogleSheets();
  const test = useTestGoogleSheets();
  const [result, setResult] = useState<GoogleSheetsTest | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { clientEmail: "", spreadsheetId: "", privateKey: "" } });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (q.data) form.reset({ clientEmail: q.data.clientEmail ?? "", spreadsheetId: q.data.spreadsheetId ?? "", privateKey: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);

  const onSubmit = form.handleSubmit(async (v) => {
    try {
      await save.mutateAsync({ clientEmail: v.clientEmail, spreadsheetId: v.spreadsheetId, ...(v.privateKey.trim() ? { privateKey: v.privateKey } : {}) });
      toast.success("Google Sheets settings saved");
      setResult(null);
    } catch {
      /* rendered below */
    }
  });

  const runTest = () =>
    test
      .mutateAsync()
      .then(setResult)
      .catch((e: unknown) => toast.error(errorMessage(e)));

  const configured = Boolean(q.data?.clientEmail && q.data?.hasPrivateKey);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <SheetIcon className="size-5 text-emerald-700 dark:text-emerald-400" aria-hidden />
          <CardTitle>Google Sheets</CardTitle>
          {q.data ? <Badge variant={configured ? "secondary" : "outline"}>{configured ? "Configured" : "Not configured"}</Badge> : null}
        </div>
        <CardDescription>Service account used by the daily batch export. Share the spreadsheet with the client email as an editor.</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        ) : q.isError ? (
          <ProblemError error={q.error} />
        ) : (
          <form id="gs-form" onSubmit={onSubmit} className="space-y-4" noValidate>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="gs-email">Client email</Label>
                <Input id="gs-email" type="email" placeholder="exporter@project.iam.gserviceaccount.com" className="font-mono text-xs" aria-invalid={Boolean(errors.clientEmail)} {...form.register("clientEmail")} />
                {errors.clientEmail ? <p className="text-xs text-destructive">{errors.clientEmail.message}</p> : null}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gs-sheet">Spreadsheet ID</Label>
                <Input id="gs-sheet" placeholder="1AbC…xyz (from the sheet URL)" className="font-mono text-xs" aria-invalid={Boolean(errors.spreadsheetId)} {...form.register("spreadsheetId")} />
                {errors.spreadsheetId ? <p className="text-xs text-destructive">{errors.spreadsheetId.message}</p> : null}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="gs-key">Private key</Label>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <KeyRound className="size-3.5" aria-hidden />
                  {q.data?.hasPrivateKey ? "A key is stored (write-only); paste a new one to replace it" : "No key stored yet"}
                </span>
              </div>
              <Textarea id="gs-key" rows={5} placeholder={"-----BEGIN PRIVATE KEY-----\n…\n-----END PRIVATE KEY-----"} className="font-mono text-xs" autoComplete="off" aria-invalid={Boolean(errors.privateKey)} {...form.register("privateKey")} />
              {errors.privateKey ? <p className="text-xs text-destructive">{errors.privateKey.message}</p> : null}
            </div>
            {save.isError ? <ProblemError error={save.error} /> : null}
            {test.isError ? <ProblemError error={test.error} title="Connection test failed" /> : null}
            {result ? (
              <Alert>
                <CheckCircle2 className="size-4 text-emerald-700 dark:text-emerald-400" />
                <AlertTitle>Connected to “{result.title}”</AlertTitle>
                <AlertDescription>
                  <p className="text-xs">
                    Spreadsheet <code className="font-mono">{result.spreadsheetId}</code> · {result.sheets.length} tab{result.sheets.length === 1 ? "" : "s"}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {result.sheets.map((s) => (
                      <Badge key={s} variant="outline">
                        {s}
                      </Badge>
                    ))}
                  </div>
                </AlertDescription>
              </Alert>
            ) : null}
          </form>
        )}
      </CardContent>
      <CardFooter className="flex-wrap justify-between gap-2 border-t">
        <span className="text-xs text-muted-foreground">{q.data?.updatedAt ? `Last saved ${formatDateTime(q.data.updatedAt)}` : "Never saved"}</span>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={runTest} disabled={!configured || test.isPending || isDirty}>
            {test.isPending ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />} Test connection
          </Button>
          <Button type="submit" form="gs-form" disabled={save.isPending || q.isPending}>
            {save.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}

export function IntegrationsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Integrations" description="Third-party services the CRM talks to. WhatsApp senders live under Connections." />
      <GoogleSheetsCard />
      <SheetSyncCard />
      <TmcCard />
      <TmcDeleteCard />
      <JotformCard />
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Cable className="size-5 text-sky-700 dark:text-sky-400" aria-hidden />
            <CardTitle>Meta apps &amp; WhatsApp</CardTitle>
          </div>
          <CardDescription>WhatsApp senders are managed on the Connections page. Meta app credentials and webhook verify tokens are there too, under Meta apps.</CardDescription>
        </CardHeader>
        <CardFooter className="gap-2 border-t">
          <Button variant="outline" size="sm" asChild>
            <Link href="/connections">Open Connections</Link>
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/connections/meta-apps">Meta apps</Link>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
