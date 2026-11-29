"use client";

import { Loader2, RotateCw } from "lucide-react";
import { toast } from "sonner";
import type { WebhookDeliveryDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { useRedeliver } from "@/features/webhooks/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { StatusBadge } from "@/components/status-badge";
import { CopyButton } from "@/components/copy-button";
import { Field, JsonBlock } from "@/components/json-block";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";

interface DeliveryDrawerProps {
  delivery: WebhookDeliveryDto | null;
  subscriptionId: string;
  onClose: () => void;
}

export function DeliveryDrawer({ delivery: d, subscriptionId, onClose }: DeliveryDrawerProps) {
  const redeliver = useRedeliver(subscriptionId);
  const isAdmin = useHasRole(["admin"]);
  return (
    <Sheet open={d !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col sm:max-w-lg">
        {d ? (
          <>
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2">
                <span className="font-mono text-base">{d.eventType}</span>
                <StatusBadge status={d.status} kind="delivery" />
              </SheetTitle>
              <SheetDescription className="flex items-center gap-1 font-mono text-xs">
                delivery {d.id}
                <CopyButton value={d.id} label="Copy delivery ID" />
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-6 overflow-y-auto px-4">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <Field label="Response code" value={d.responseStatus ?? "—"} />
                <Field label="Duration" value={d.durationMs !== null ? `${d.durationMs} ms` : "—"} />
                <Field label="Attempts" value={d.attempts} />
                <Field label="Next attempt" value={formatDateTime(d.nextAttemptAt)} />
                <Field label="Created" value={formatDateTime(d.createdAt)} />
                <Field label="Delivered" value={formatDateTime(d.deliveredAt)} />
                <Field label="Event ID" value={<span className="font-mono text-xs">{d.eventId}</span>} className="col-span-2" />
              </dl>
              {d.lastError ? (
                <section>
                  <h4 className="mb-1 text-sm font-medium text-destructive">Last error</h4>
                  <pre className="overflow-x-auto rounded-md bg-destructive/10 p-3 text-xs whitespace-pre-wrap text-destructive">{d.lastError}</pre>
                </section>
              ) : null}
              <JsonBlock title="Payload" value={d.payload} />
              {d.responseBody ? (
                <section>
                  <h4 className="mb-1 text-sm font-medium">Response body</h4>
                  <pre className="max-h-48 overflow-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap">{d.responseBody}</pre>
                </section>
              ) : null}
            </div>
            {isAdmin && d.status !== "pending" ? (
              <SheetFooter className="border-t">
                <Button
                  variant="outline"
                  disabled={redeliver.isPending}
                  onClick={() =>
                    redeliver
                      .mutateAsync(d.id)
                      .then(() => {
                        toast.success("Redelivery queued");
                        onClose();
                      })
                      .catch((e: unknown) => toast.error(errorMessage(e)))
                  }
                >
                  {redeliver.isPending ? <Loader2 className="size-4 animate-spin" /> : <RotateCw className="size-4" />} Redeliver
                </Button>
              </SheetFooter>
            ) : null}
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
