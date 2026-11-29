"use client";

import { describeSendError } from "../send-errors";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { useResendFailed } from "@/features/campaigns/hooks";
import type { ErrorSummary } from "@/features/campaigns/types";
import { formatCount } from "@/components/stat-tile";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface ResendFailedDialogProps {
  campaignId: string;
  campaignName: string;
  errors: ErrorSummary;
  /** "loading" while the breakdown loads, the error if it failed, null once it is in. */
  errorsState?: "loading" | unknown;
  failedCount: number;
  disabled?: boolean;
}

export function ResendFailedDialog({ campaignId, campaignName, errors, errorsState = null, failedCount, disabled }: ResendFailedDialogProps) {
  const [open, setOpen] = useState(false);
  const [codes, setCodes] = useState<Set<number>>(new Set());
  const [name, setName] = useState("");
  const resend = useResendFailed();
  const router = useRouter();
  const coded = errors.filter((e): e is ErrorSummary[number] & { errorCode: number } => e.errorCode !== null);
  const selectedCount = codes.size ? coded.filter((e) => codes.has(e.errorCode)).reduce((n, e) => n + e.count, 0) : failedCount;

  const toggle = (code: number) => setCodes((s) => { const n = new Set(s); if (n.has(code)) n.delete(code); else n.add(code); return n; });

  const submit = () =>
    resend.mutateAsync({ id: campaignId, body: { ...(codes.size ? { errorCodes: [...codes] } : {}), ...(name.trim() ? { name: name.trim() } : {}) } })
      .then((child) => { toast.success(`Resend campaign "${child.name}" submitted`); setOpen(false); router.push(`/campaigns/${child.id}`); })
      .catch(() => undefined);

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) resend.reset(); }}>
      <DialogTrigger asChild>
        <Button size="sm" disabled={disabled || failedCount === 0}><RotateCcw className="size-4" /> Resend failed</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Resend to failed recipients</DialogTitle>
          <DialogDescription>Creates and submits a child campaign with the same template and sender. Tick the reasons to resend only those, or leave all unticked to resend every failure.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {errorsState === "loading" ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading the reasons for failure…</p>
          ) : errorsState ? (
            <div className="space-y-1">
              <ProblemError error={errorsState} compact />
              <p className="text-sm text-muted-foreground">The reasons couldn&apos;t be loaded, so they can&apos;t be picked. Resending now includes all {formatCount(failedCount)} failed recipients.</p>
            </div>
          ) : coded.length ? (
            <div className="max-h-56 space-y-2 overflow-y-auto rounded-md border p-3">
              {coded.map((e) => (
                <label key={e.errorCode} className="flex cursor-pointer items-start gap-2 text-sm">
                  <Checkbox checked={codes.has(e.errorCode)} onCheckedChange={() => toggle(e.errorCode)} className="mt-0.5" />
                  <span className="min-w-0 flex-1">
                    {describeSendError(e.errorCode, e.errorTitle, e.sample) ?? "No reason recorded"} <span className="text-muted-foreground">· {formatCount(e.count)}</span>
                    <span className="block truncate font-mono text-xs text-muted-foreground">Code {e.errorCode}</span>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No error breakdown available; all {formatCount(failedCount)} failed recipients will be included.</p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="rf-name">Campaign name (optional)</Label>
            <Input id="rf-name" placeholder={`${campaignName} - resend`} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          {resend.isError ? <ProblemError error={resend.error} compact /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={resend.isPending}>Cancel</Button>
          <Button onClick={submit} disabled={resend.isPending || selectedCount === 0}>
            {resend.isPending ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />} Resend to {formatCount(selectedCount)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
