"use client";

import { describeSendError } from "../send-errors";
import { useState } from "react";
import { CheckCircle2, Loader2, Send, XCircle } from "lucide-react";
import { useTestSend } from "@/features/campaigns/hooks";
import type { SampleContext, TestSendResult } from "@/features/campaigns/types";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function TestSendDialog({ campaignId, sample, trigger }: { campaignId: string; sample?: SampleContext; trigger?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [result, setResult] = useState<TestSendResult | null>(null);
  const send = useTestSend();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone.trim()) return;
    send.mutateAsync({ id: campaignId, phone: phone.trim(), sample }).then(setResult).catch(() => setResult(null));
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setResult(null); send.reset(); } }}>
      <DialogTrigger asChild>{trigger ?? <Button variant="outline" size="sm"><Send className="size-4" /> Test send</Button>}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Send a test message</DialogTitle>
            <DialogDescription>Sends this campaign&apos;s template with the sample values to one number. Counts against the sender&apos;s limits.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="ts-phone">Phone</Label>
            <Input id="ts-phone" type="tel" placeholder="+91 98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
          </div>
          {result ? (
            result.ok ? (
              <p className="flex items-center gap-2 rounded-md bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
                <CheckCircle2 className="size-4" /> <span title={result.wamid ?? undefined}>Sent — check the phone. It can take a minute to arrive.</span>
              </p>
            ) : (
              <div className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                <XCircle className="mt-0.5 size-4 shrink-0" />
                <div>
                  <p className="font-medium">{describeSendError(typeof result.error?.code === "number" ? result.error.code : null, result.error?.title, result.error?.message) ?? "WhatsApp didn't accept the message."}</p>
                  {result.error?.message ? <p className="text-xs opacity-80">WhatsApp said: {result.error.message}{result.error.code !== undefined && result.error.code !== null ? ` (code ${result.error.code})` : ""}</p> : null}
                </div>
              </div>
            )
          ) : null}
          {send.isError ? <ProblemError error={send.error} compact /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Close</Button>
            <Button type="submit" disabled={send.isPending || !phone.trim()}>{send.isPending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Send test</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
