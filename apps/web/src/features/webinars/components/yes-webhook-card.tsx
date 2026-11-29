"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Save, Send } from "lucide-react";
import { toast } from "sonner";
import { api, unwrap } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/problem";
import { useMe } from "@/features/auth/hooks";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/**
 * Where missing people are registered. The address is saved by an admin; "Send automatically" sends each
 * person once, when they are still missing 5 minutes after pressing yes. Anything that fails shows on its row.
 */
export function YesWebhookCard({ missing }: { missing: number }) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const isAdmin = me?.role === "admin";
  const settings = useQuery({ queryKey: ["webinar-yes", "settings"], queryFn: () => unwrap(api.GET("/v1/webinar-yes/settings")) });
  const [url, setUrl] = useState("");
  useEffect(() => { setUrl(settings.data?.webhookUrl ?? ""); }, [settings.data?.webhookUrl]);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["webinar-yes"] });
  const save = useMutation({
    mutationFn: (body: { webhookUrl?: string | null; mode?: "report" | "send" }) => unwrap(api.PUT("/v1/webinar-yes/settings", { body })),
    onSuccess: () => { toast.success("Saved"); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const sendAll = useMutation({
    mutationFn: () => unwrap(api.POST("/v1/webinar-yes/send", { body: {} })),
    onSuccess: (r) => { (r.failed ? toast.error : toast.success)(`Sent ${r.sent}${r.failed ? `, ${r.failed} failed (reason on each row)` : ""}`); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const s = settings.data;
  const saved = s?.webhookUrl ?? null;
  const badUrl = url.trim() !== "" && !url.trim().startsWith("https://");

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Registration webhook</CardTitle>
        <CardDescription>Each missing person is sent once with full name, first name, last name, email, mobile and the WABA number their yes came in on (both as 91XXXXXXXXXX). Send one row first with its Send button and check it arrived.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {settings.isError ? <ProblemError error={settings.error} /> : null}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-72 flex-1 space-y-1.5">
            <Label htmlFor="yes-hook">Webhook address</Label>
            <Input id="yes-hook" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://connect.pabbly.com/workflow/sendwebhookdata/…" disabled={!isAdmin} aria-invalid={badUrl} />
          </div>
          <Button variant="outline" disabled={!isAdmin || badUrl || url.trim() === (saved ?? "") || save.isPending} onClick={() => save.mutate({ webhookUrl: url.trim() || null })}>
            {save.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}Save address
          </Button>
        </div>
        {badUrl ? <p className="text-xs text-destructive">The address must start with https://</p> : null}
        {!isAdmin ? <p className="text-muted-foreground text-xs">Only an admin can change the address or switch sending on.</p> : null}
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={s?.mode === "send"} disabled={!isAdmin || !saved || save.isPending} onCheckedChange={(on) => save.mutate({ mode: on ? "send" : "report" })} aria-label="Send missing people automatically" />
            Send automatically when someone is still missing 5 minutes after pressing yes
          </label>
          <Button size="sm" variant="outline" disabled={!saved || missing === 0 || sendAll.isPending} onClick={() => sendAll.mutate()}>
            {sendAll.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Send className="mr-2 size-4" />}Send all {missing} missing now
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
