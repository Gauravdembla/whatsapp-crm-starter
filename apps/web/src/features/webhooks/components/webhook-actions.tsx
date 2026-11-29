"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ListOrdered, MoreHorizontal, Pencil, Radio, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import type { WebhookSubscriptionDto, WebhookTestResponse } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { useDeleteWebhook, useTestWebhook } from "@/features/webhooks/hooks";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/json-block";

export function TestPingDialog({ result, name, onClose }: { result: WebhookTestResponse | null; name: string; onClose: () => void }) {
  return (
    <Dialog open={result !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {result?.ok ? <CheckCircle2 className="size-5 text-emerald-700 dark:text-emerald-400" /> : <XCircle className="size-5 text-destructive" />}
            Test ping {result?.ok ? "succeeded" : "failed"}
          </DialogTitle>
          <DialogDescription>A signed `ping` event was posted to {name}. Test pings are not recorded as deliveries.</DialogDescription>
        </DialogHeader>
        {result ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Field label="HTTP status" value={result.status ?? "No response"} />
            <Field label="Duration" value={`${result.durationMs} ms`} />
            {result.error ? <Field label="Error" value={<span className="text-destructive">{result.error}</span>} className="col-span-2" /> : null}
            {result.body ? <Field label="Response body" value={<pre className="max-h-40 overflow-auto rounded bg-muted p-2 font-mono text-xs whitespace-pre-wrap">{result.body}</pre>} className="col-span-2" /> : null}
          </dl>
        ) : null}
        <DialogFooter>
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function useTestPing() {
  const test = useTestWebhook();
  const [result, setResult] = useState<WebhookTestResponse | null>(null);
  const [name, setName] = useState("");
  const run = (s: WebhookSubscriptionDto) => {
    setName(s.name);
    test
      .mutateAsync(s.id)
      .then(setResult)
      .catch((e: unknown) => toast.error(errorMessage(e)));
  };
  return { run, pending: test.isPending, dialog: <TestPingDialog result={result} name={name} onClose={() => setResult(null)} /> };
}

interface WebhookActionsProps {
  subscription: WebhookSubscriptionDto;
  onEdit: (s: WebhookSubscriptionDto) => void;
  onTest: (s: WebhookSubscriptionDto) => void;
  showDeliveries?: boolean;
}

export function WebhookActions({ subscription: s, onEdit, onTest, showDeliveries = true }: WebhookActionsProps) {
  const router = useRouter();
  const remove = useDeleteWebhook();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${s.name}`} onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48" onClick={(e) => e.stopPropagation()}>
          {showDeliveries ? (
            <DropdownMenuItem onClick={() => router.push(`/automation/webhooks/${s.id}`)}>
              <ListOrdered className="size-4" /> Deliveries
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={() => onEdit(s)}>
            <Pencil className="size-4" /> Edit
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onTest(s)}>
            <Radio className="size-4" /> Send test ping
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
            <Trash2 className="size-4" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${s.name}?`}
        description="Pending deliveries are dropped and the delivery history is removed. Consumers stop receiving events immediately."
        confirmLabel="Delete webhook"
        destructive
        onConfirm={() =>
          remove
            .mutateAsync(s.id)
            .then(() => toast.success(`${s.name} deleted`))
            .catch((e: unknown) => toast.error(errorMessage(e)))
        }
      />
    </>
  );
}
