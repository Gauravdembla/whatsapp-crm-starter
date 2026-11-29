"use client";

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { PROVIDERS } from "@aoe/shared";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useMetaApps } from "@/features/meta-apps/hooks";
import { useCreateConnection, usePatchConnection } from "@/features/connections/hooks";
import { PROVIDER_OPTIONS } from "@/features/connections/constants";
import type { ConnectionDto, CreateConnectionBody, PatchConnectionBody } from "@/features/connections/types";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";

const NONE = "__none";
const optional = (s: z.ZodString) => s.trim().optional().or(z.literal(""));

const schema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  provider: z.enum(PROVIDERS),
  metaAppId: z.string().optional(),
  phoneNumberId: z.string().trim().min(1, "Phone number ID is required"),
  wabaId: optional(z.string()),
  businessManagerId: optional(z.string()),
  graphVersion: optional(z.string().regex(/^v\d+\.\d+$/, "Like v21.0")),
  apiBaseUrl: optional(z.string().url("Enter a full URL")),
  accessToken: z.string().optional(),
  crmApiKey: optional(z.string()),
  ratePerSec: z.string().regex(/^\d+$/, "Whole number").refine((v) => Number(v) >= 1 && Number(v) <= 80, "1–80"),
  sendConcurrency: z.string().regex(/^\d+$/, "Whole number").refine((v) => Number(v) >= 1 && Number(v) <= 50, "1–50"),
});
type Values = z.infer<typeof schema>;

const blank = (provider: Values["provider"] = "meta_cloud"): Values => ({
  name: "", provider, metaAppId: NONE, phoneNumberId: "", wabaId: "", businessManagerId: "", graphVersion: "",
  apiBaseUrl: "", accessToken: "", crmApiKey: "", ratePerSec: "9", sendConcurrency: "6",
});
const fromConnection = (c: ConnectionDto): Values => ({
  name: c.name, provider: c.provider, metaAppId: c.metaAppId ?? NONE, phoneNumberId: c.phoneNumberId, wabaId: c.wabaId ?? "", businessManagerId: c.businessManagerId ?? "",
  graphVersion: c.graphVersion, apiBaseUrl: c.apiBaseUrl ?? "", accessToken: "", crmApiKey: "", ratePerSec: String(c.ratePerSec), sendConcurrency: String(c.sendConcurrency),
});

const nul = (s: string | undefined) => (s && s.trim() ? s.trim() : null);

function toBody(v: Values): PatchConnectionBody {
  const wateam = v.provider === "wateam";
  return {
    name: v.name, provider: v.provider, metaAppId: wateam || !v.metaAppId || v.metaAppId === NONE ? null : v.metaAppId, phoneNumberId: v.phoneNumberId,
    wabaId: nul(v.wabaId), businessManagerId: nul(v.businessManagerId), ...(nul(v.graphVersion) ? { graphVersion: v.graphVersion?.trim() } : {}),
    apiBaseUrl: wateam ? nul(v.apiBaseUrl) : null, ...(v.accessToken?.trim() ? { accessToken: v.accessToken.trim() } : {}),
    ...(wateam && v.crmApiKey?.trim() ? { crmApiKey: v.crmApiKey.trim() } : {}),
    ratePerSec: Number(v.ratePerSec), sendConcurrency: Number(v.sendConcurrency),
  };
}

interface ConnectionSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When set the sheet edits this connection; otherwise it creates one. */
  connection?: ConnectionDto | null;
  /** Provider a new connection starts on, so a provider-scoped page creates the right kind. */
  defaultProvider?: Values["provider"];
  onSaved?: (c: ConnectionDto) => void;
}

export function ConnectionSheet({ open, onOpenChange, connection, defaultProvider, onSaved }: ConnectionSheetProps) {
  const create = useCreateConnection();
  const patch = usePatchConnection();
  const metaApps = useMetaApps();
  const editing = Boolean(connection);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: blank() });
  const { errors } = form.formState;
  const provider = form.watch("provider");
  const metaAppId = form.watch("metaAppId");
  const wateam = provider === "wateam";
  const busy = create.isPending || patch.isPending;
  const error = create.error ?? patch.error;

  useEffect(() => {
    if (!open) return;
    form.reset(connection ? fromConnection(connection) : blank(defaultProvider));
    create.reset();
    patch.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, connection, defaultProvider, form]);

  const onSubmit = form.handleSubmit(async (v) => {
    if (!editing && !v.accessToken?.trim()) {
      form.setError("accessToken", { message: "Access token is required" });
      return;
    }
    try {
      const body = toBody(v);
      const saved = connection ? await patch.mutateAsync({ id: connection.id, body }) : await create.mutateAsync(body as CreateConnectionBody);
      toast.success(connection ? "Connection updated" : `Connection ${saved.name} created`);
      onSaved?.(saved);
      onOpenChange(false);
    } catch {
      /* rendered by ProblemError */
    }
  });

  const field = (id: keyof Values, label: string, input: React.ReactNode, hint?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`cn-${id}`}>{label}</Label>
      {input}
      {errors[id] ? <p className="text-xs text-destructive">{errors[id]?.message as string}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );

  return (
    <Sheet open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <SheetContent className="flex w-full flex-col sm:max-w-lg">
        <form onSubmit={onSubmit} className="flex h-full flex-col" noValidate>
          <SheetHeader>
            <SheetTitle>{editing ? `Edit ${connection?.name}` : "New connection"}</SheetTitle>
            <SheetDescription>{editing ? "Tokens are write-only: leave the field blank to keep the current one." : "A WhatsApp sender number on Wa Cloud or Wa Team."}</SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-4">
            {field("name", "Name", <Input id="cn-name" autoFocus aria-invalid={Boolean(errors.name)} {...form.register("name")} />)}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("provider", "Provider", (
                <Select value={provider} onValueChange={(v) => form.setValue("provider", v as Values["provider"])}>
                  <SelectTrigger id="cn-provider" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PROVIDER_OPTIONS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              ))}
              {!wateam
                ? field("metaAppId", "Meta app", (
                    <>
                      <Select value={metaAppId ?? NONE} onValueChange={(v) => form.setValue("metaAppId", v)} disabled={metaApps.isError}>
                        <SelectTrigger id="cn-metaAppId" className="w-full"><SelectValue placeholder={metaApps.isError ? "Couldn't load Meta apps" : "None"} /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>None</SelectItem>
                          {(metaApps.data ?? []).map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      {metaApps.isError ? <ProblemError error={metaApps.error} compact className="pt-1" /> : null}
                    </>
                  ), metaApps.isError ? "Left as it was: the list couldn't be loaded, so it can't be changed right now." : "Receives delivery and read updates for this number.")
                : field("apiBaseUrl", "API base URL", <Input id="cn-apiBaseUrl" placeholder="https://…" aria-invalid={Boolean(errors.apiBaseUrl)} {...form.register("apiBaseUrl")} />)}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {field("phoneNumberId", wateam ? "Channel / phone ID" : "Phone number ID", <Input id="cn-phoneNumberId" aria-invalid={Boolean(errors.phoneNumberId)} {...form.register("phoneNumberId")} />)}
              {!wateam ? field("wabaId", "WhatsApp Business Account ID", <Input id="cn-wabaId" {...form.register("wabaId")} />, "Needed for template sync.") : null}
            </div>
            {!wateam ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {field("businessManagerId", "Business manager ID", <Input id="cn-businessManagerId" {...form.register("businessManagerId")} />)}
                {field("graphVersion", "Graph version", <Input id="cn-graphVersion" placeholder="v21.0" aria-invalid={Boolean(errors.graphVersion)} {...form.register("graphVersion")} />, "Meta's API version — leave as is unless the CRM team says otherwise.")}
              </div>
            ) : null}
            {field("accessToken", editing ? "New access token" : "Access token", (
              <Input id="cn-accessToken" type="password" autoComplete="off" placeholder={editing ? `Unchanged (ends in …${connection?.tokenLast4 ?? "????"})` : ""} aria-invalid={Boolean(errors.accessToken)} {...form.register("accessToken")} />
            ), "Stored encrypted; never shown again.")}
            {wateam ? field("crmApiKey", editing ? "New CRM API key" : "CRM API key", <Input id="cn-crmApiKey" type="password" autoComplete="off" placeholder={editing && connection?.hasCrmApiKey ? "Unchanged" : ""} {...form.register("crmApiKey")} />) : null}
            {/* Messaging tier and daily limit are deliberately absent: they get their own per-number
                settings area later. The API and the sending engine still use the stored values, and a
                PATCH that omits `dailyLimit` leaves whatever is already set alone. */}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("ratePerSec", "Messages per second", <Input id="cn-ratePerSec" type="number" min={1} max={80} aria-invalid={Boolean(errors.ratePerSec)} {...form.register("ratePerSec")} />)}
              {field("sendConcurrency", "Sent at once", <Input id="cn-sendConcurrency" type="number" min={1} max={50} aria-invalid={Boolean(errors.sendConcurrency)} {...form.register("sendConcurrency")} />)}
            </div>
            {error ? <ProblemError error={error} compact /> : null}
          </div>
          <SheetFooter className="flex-row justify-end gap-2 border-t">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null} {editing ? "Save changes" : "Create connection"}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
