"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import type { CreatedWebhookResponse, WebhookEventType, WebhookSubscriptionDto } from "@/lib/api/dto";
import { useCreateWebhook, useEventCatalogue, usePatchWebhook } from "@/features/webhooks/hooks";
import { ProblemError } from "@/components/problem-error";
import { SecretReveal } from "@/components/secret-reveal";
import { KeyValueEditor, recordToRows, rowsToRecord, type KeyValueRow } from "@/components/key-value-editor";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

const schema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  url: z.string().trim().url("Enter a full http(s) URL").refine((u) => /^https?:\/\//i.test(u), "Must start with http(s)://"),
  events: z.array(z.string()).min(1, "Pick at least one event"),
  isEnabled: z.boolean(),
});
type Values = z.infer<typeof schema>;

const toValues = (s: WebhookSubscriptionDto | null): Values => ({ name: s?.name ?? "", url: s?.url ?? "", events: s?.events ?? [], isEnabled: s?.isEnabled ?? true });

interface WebhookFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subscription: WebhookSubscriptionDto | null;
}

export function WebhookFormSheet({ open, onOpenChange, subscription }: WebhookFormSheetProps) {
  const create = useCreateWebhook();
  const patch = usePatchWebhook();
  const catalogue = useEventCatalogue();
  const mutation = subscription ? patch : create;
  const [headers, setHeaders] = useState<KeyValueRow[]>([]);
  const [created, setCreated] = useState<CreatedWebhookResponse | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: toValues(subscription) });
  const { errors } = form.formState;
  const [events, isEnabled] = form.watch(["events", "isEnabled"]);

  useEffect(() => {
    if (open) {
      form.reset(toValues(subscription));
      setHeaders(recordToRows(subscription?.headers));
      setCreated(null);
      create.reset();
      patch.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, subscription?.id, subscription?.updatedAt]);

  type CatalogueEvent = { type: WebhookEventType; description: string; highVolume: boolean; batched: boolean };

  /** Per-message events are kept out of the normal prefix groups and shown in their own high-volume block. */
  const { groups, messageEvents } = useMemo(() => {
    const byPrefix = new Map<string, CatalogueEvent[]>();
    const high: CatalogueEvent[] = [];
    for (const e of (catalogue.data?.events ?? []) as CatalogueEvent[]) {
      if (e.highVolume) { high.push(e); continue; }
      const prefix = e.type.split(".")[0] ?? e.type;
      byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), e]);
    }
    return { groups: [...byPrefix.entries()], messageEvents: high };
  }, [catalogue.data]);
  const batching = catalogue.data?.batching;

  const toggle = (types: string | string[], on: boolean) => {
    const list = Array.isArray(types) ? types : [types];
    const current = form.getValues("events");
    const next = on ? [...new Set([...current, ...list])] : current.filter((e) => !list.includes(e));
    form.setValue("events", next, { shouldValidate: form.formState.isSubmitted });
  };

  const onSubmit = form.handleSubmit(async (v) => {
    const body = { name: v.name, url: v.url, events: v.events as WebhookEventType[], isEnabled: v.isEnabled, headers: headers.some((h) => h.key.trim()) ? rowsToRecord(headers) : null };
    try {
      if (subscription) {
        await patch.mutateAsync({ id: subscription.id, body });
        toast.success(`Saved ${v.name}`);
        onOpenChange(false);
      } else {
        setCreated(await create.mutateAsync(body));
        toast.success(`Created ${v.name}`);
      }
    } catch {
      /* rendered below */
    }
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-xl">
        {created ? (
          <>
            <SheetHeader>
              <SheetTitle>{created.name} created</SheetTitle>
              <SheetDescription>Copy the signing secret now; it is never shown again.</SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-4 overflow-y-auto px-4">
              <SecretReveal title="Signing secret" value={created.secret} description="Each delivery carries an X-AOE-Signature header: a signature that proves the message came from this CRM. Verify it like this:">
                <pre className="mt-2 overflow-x-auto rounded bg-muted p-2 font-mono text-[11px] leading-relaxed">
                  {`X-AOE-Signature: v1=<hex hmac_sha256(secret, ts + "." + body)>\nX-AOE-Timestamp: <ts>`}
                </pre>
              </SecretReveal>
              <p className="text-xs text-muted-foreground">Retries: 1m, 5m, 30m, 2h, 12h, then the delivery is marked dead. 20 consecutive failures disable the subscription.</p>
            </div>
            <SheetFooter className="border-t">
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </SheetFooter>
          </>
        ) : (
          <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
            <SheetHeader>
              <SheetTitle>{subscription ? `Edit ${subscription.name}` : "New webhook"}</SheetTitle>
              <SheetDescription>Signed JSON POSTs for the events you choose. Deliveries are retried automatically.</SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-4">
              <div className="space-y-1.5">
                <Label htmlFor="wh-name">Name</Label>
                <Input id="wh-name" autoFocus placeholder="n8n · lead sync" aria-invalid={Boolean(errors.name)} {...form.register("name")} />
                {errors.name ? <p className="text-xs text-destructive">{errors.name.message}</p> : null}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wh-url">Endpoint URL</Label>
                <Input id="wh-url" type="url" placeholder="https://hooks.example.com/aoe" className="font-mono text-xs" aria-invalid={Boolean(errors.url)} {...form.register("url")} />
                {errors.url ? <p className="text-xs text-destructive">{errors.url.message}</p> : null}
              </div>
              <div className="flex items-center gap-2">
                <Switch id="wh-enabled" checked={isEnabled} onCheckedChange={(c) => form.setValue("isEnabled", c)} />
                <Label htmlFor="wh-enabled" className="font-normal">
                  Enabled
                </Label>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Events</Label>
                  <span className="text-xs text-muted-foreground">{events.length} selected</span>
                </div>
                {catalogue.isPending ? (
                  <Skeleton className="h-40 w-full" />
                ) : catalogue.isError ? (
                  <ProblemError error={catalogue.error} compact />
                ) : (
                  <div className="space-y-4">
                    <div className="space-y-3 rounded-md border p-3">
                      {groups.map(([prefix, list]) => (
                        <div key={prefix}>
                          <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{prefix.replace(/_/g, " ")}</p>
                          <div className="space-y-1.5">
                            {list.map((e) => (
                              <label key={e.type} className="flex cursor-pointer items-start gap-2 text-sm">
                                <Checkbox className="mt-0.5" checked={events.includes(e.type)} onCheckedChange={(c) => toggle(e.type, Boolean(c))} />
                                <span className="min-w-0">
                                  <span className="font-mono text-xs">{e.type}</span>
                                  <span className="block text-xs text-muted-foreground">{e.description}</span>
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>

                    {messageEvents.length ? (
                      <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50/60 p-3 dark:border-amber-500/40 dark:bg-amber-500/5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-amber-800 dark:text-amber-300">
                            <TriangleAlert className="size-3.5" aria-hidden /> Per-message events — high volume
                          </p>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="-my-1 h-6 px-2 text-xs"
                            onClick={() => toggle(messageEvents.map((e) => e.type), !messageEvents.every((e) => events.includes(e.type)))}
                          >
                            {messageEvents.every((e) => events.includes(e.type)) ? "Clear all" : "Select all"}
                          </Button>
                        </div>
                        <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
                          One 50,000-recipient campaign can produce up to 200,000 of these. They are grouped into batches of{" "}
                          <span className="font-medium tabular-nums">{batching?.size ?? 100}</span> events per POST (flushed every{" "}
                          <span className="font-medium tabular-nums">{batching?.flushSeconds ?? 5}s</span>), so the body carries{" "}
                          <span className="font-mono">data.events[]</span> instead of one event. Make sure your endpoint can take the traffic.
                        </p>
                        <div className="space-y-1.5 pt-1">
                          {messageEvents.map((e) => (
                            <label key={e.type} className="flex cursor-pointer items-start gap-2 text-sm">
                              <Checkbox className="mt-0.5" checked={events.includes(e.type)} onCheckedChange={(c) => toggle(e.type, Boolean(c))} />
                              <span className="min-w-0">
                                <span className="font-mono text-xs">{e.type}</span>
                                <span className="block text-xs text-muted-foreground">{e.description.replace(/^HIGH VOLUME — /, "")}</span>
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
                {errors.events ? <p className="text-xs text-destructive">{errors.events.message}</p> : null}
              </div>

              <div className="space-y-2">
                <Label>Custom headers</Label>
                <p className="text-xs text-muted-foreground">Sent with every delivery, e.g. an Authorization header your endpoint expects. Content-Type and X-AOE-* are reserved.</p>
                <KeyValueEditor rows={headers} onChange={setHeaders} keyPlaceholder="Header" valuePlaceholder="Value" addLabel="Add header" />
              </div>

              {mutation.isError ? <ProblemError error={mutation.error} /> : null}
            </div>
            <SheetFooter className="flex-row justify-end border-t">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
                Cancel
              </Button>
              <Button type="submit" disabled={mutation.isPending}>
                {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null} {subscription ? "Save changes" : "Create webhook"}
              </Button>
            </SheetFooter>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
