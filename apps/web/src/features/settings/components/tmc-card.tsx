"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Save, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/problem";
import { useHasRole } from "@/components/auth/require-role";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

/** the owner (14 Oct 2026): a run's rows go to tmc campaign_data from the CRM, not from the sheet's sidebar. The sheet stays. */
export function TmcCard() {
  const qc = useQueryClient();
  const isAdmin = useHasRole(["admin"]);
  const q = useQuery({ queryKey: ["tmc", "settings"], queryFn: () => unwrap(api.GET("/v1/tmc/settings")) });
  const [url, setUrl] = useState("");
  useEffect(() => { if (q.data) setUrl(q.data.url); }, [q.data]);
  const save = useMutation({
    mutationFn: (body: { enabled?: boolean; url?: string }) => unwrap(api.PUT("/v1/tmc/settings", { body })),
    onSuccess: (s) => { qc.setQueryData(["tmc", "settings"], s); toast.success(s.enabled ? "Every new run is uploaded to tmc after its sheet tab is written." : "Automatic upload to tmc is off; the Upload to tmc buttons on a run still work."); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isPending) return <Skeleton className="h-32 w-full" />;
  if (q.isError) return <ProblemError error={q.error} title="The tmc settings couldn't be loaded" />;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2"><UploadCloud className="size-5 text-sky-700 dark:text-sky-400" aria-hidden /><CardTitle>tmc campaign data</CardTitle></div>
            <CardDescription>
              Sends each run&apos;s rows (batch id, name, mobile) to legacy.example.com campaign_data, 500 a request, the way the sheet&apos;s Upload Bulk Data sidebar did.
              Rows without a name are left out and counted. tmc skips rows it already has, so uploading again is safe. Each batch on a run&apos;s page shows what tmc accepted.
            </CardDescription>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={q.data.enabled} disabled={!isAdmin || save.isPending} onCheckedChange={(on) => save.mutate({ enabled: on })} aria-label="Automatic upload to tmc on or off" />
            {q.data.enabled ? "Automatic: on" : "Automatic: off"}
          </label>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">While this is off, nothing is sent by itself; use <strong>Upload</strong> on one batch of a run to test, then switch it on.</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-80 flex-1 space-y-1.5"><Label htmlFor="tmc-url">Endpoint</Label><Input id="tmc-url" value={url} disabled={!isAdmin} onChange={(e) => setUrl(e.target.value)} /></div>
          <Button size="sm" variant="outline" disabled={!isAdmin || url === q.data.url || save.isPending} onClick={() => save.mutate({ url })}>{save.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}Save</Button>
        </div>
      </CardContent>
    </Card>
  );
}
