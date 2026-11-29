"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Megaphone } from "lucide-react";
import { toast } from "sonner";
import { useCreateCampaignsForRun } from "@/features/batches/hooks";
import type { BatchDto } from "@/features/batches/types";
import { useConnectionTemplates } from "@/features/connections/hooks";
import type { TemplateDto } from "@/features/connections/types";
import { TokenInput } from "@/components/campaign-wizard/token-picker";
import { istToIso, namedParamKeys } from "@/components/campaign-wizard/wizard-state";
import { WhatsAppBubble } from "@/components/whatsapp-preview/whatsapp-bubble";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

interface Props {
  runId: string;
  batches: BatchDto[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: (n: number) => void;
}

/**
 * Creates one campaign per assigned batch. The template is chosen by name (each sender resolves its own
 * approved copy), so the picker lists templates of the first assigned connection.
 */
export function CreateCampaignsDialog({ runId, batches, open, onOpenChange, onCreated }: Props) {
  const assigned = useMemo(() => batches.filter((b) => b.connectionId && !b.campaignId), [batches]);
  const firstConn = assigned[0]?.connectionId ?? null;
  const templates = useConnectionTemplates(open ? firstConn : null, { status: "APPROVED" });
  const create = useCreateCampaignsForRun();
  const [templateName, setTemplateName] = useState("");
  const [bodyParams, setBodyParams] = useState<string[]>([]);
  const [named, setNamed] = useState<Record<string, string>>({});
  const [headerText, setHeaderText] = useState("");
  const [mediaLink, setMediaLink] = useState("");
  const [buttonParams, setButtonParams] = useState<Record<number, string>>({});
  const [scheduleType, setScheduleType] = useState<"immediate" | "scheduled">("immediate");
  const [scheduledAt, setScheduledAt] = useState("");
  const t: TemplateDto | undefined = (templates.data ?? []).find((x) => x.name === templateName);
  const namedKeys = namedParamKeys(t);
  const format = t?.headerFormat.toUpperCase() ?? "NONE";
  const isMedia = format === "IMAGE" || format === "VIDEO" || format === "DOCUMENT";

  useEffect(() => { if (!open) { setTemplateName(""); setBodyParams([]); setNamed({}); setHeaderText(""); setMediaLink(""); setButtonParams({}); create.reset(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const uniqueNames = useMemo(() => [...new Map((templates.data ?? []).map((x) => [x.name, x])).values()], [templates.data]);
  const bodyFilled = namedKeys.length ? namedKeys.every((k) => (named[k] ?? "").trim()) : Array.from({ length: t?.bodyParamCount ?? 0 }).every((_, i) => (bodyParams[i] ?? "").trim());
  const missing = [
    !t && "a template",
    t && !bodyFilled && "every {{…}} value in the message",
    t && format === "TEXT" && t.headerParamCount > 0 && !headerText.trim() && "the header text",
    isMedia && !mediaLink.trim() && `the header ${format.toLowerCase()} link`,
    t && !t.buttons.filter((b) => b.has_param).every((b) => (buttonParams[b.index] ?? "").trim()) && "the button values",
    scheduleType === "scheduled" && istToIso(scheduledAt) === null && "the start time",
  ].filter((m): m is string => Boolean(m));
  const complete = missing.length === 0;

  const submit = () => {
    if (!t) return;
    const headerParam = format === "TEXT" && t.headerParamCount ? { kind: "text" as const, text: headerText.trim() } : isMedia ? { kind: format.toLowerCase() as "image" | "video" | "document", link: mediaLink.trim() } : null;
    create.mutateAsync({
      id: runId,
      body: {
        templateName: t.name, templateLanguage: t.language,
        bodyParams: namedKeys.length ? Object.fromEntries(namedKeys.map((k) => [k, named[k] ?? ""])) : bodyParams.slice(0, t.bodyParamCount),
        headerParam, buttonParams: t.buttons.filter((b) => b.has_param).map((b) => ({ index: b.index, value: buttonParams[b.index] ?? "" })),
        scheduleType, scheduledAt: scheduleType === "scheduled" ? istToIso(scheduledAt) : null,
      },
    }).then((r) => { toast.success(`${r.campaigns.length} campaigns created`); onOpenChange(false); onCreated(r.campaigns.length); }).catch(() => undefined);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create campaigns for {assigned.length} batch{assigned.length === 1 ? "" : "es"}</DialogTitle>
          <DialogDescription>One campaign per assigned batch, each sent from its own connection. Every sender must have an approved template with this name.</DialogDescription>
        </DialogHeader>
        {assigned.length === 0 ? <p className="text-sm text-muted-foreground">Allocate senders to the batches first.</p> : (
          <div className="grid gap-6 sm:grid-cols-5">
            <div className="space-y-4 sm:col-span-3">
              <div className="space-y-1.5">
                <Label htmlFor="cc-template">Template</Label>
                {templates.isPending ? <Skeleton className="h-9 w-full" /> : templates.isError ? (
                  <ProblemError error={templates.error} compact title="Templates couldn't be loaded" />
                ) : uniqueNames.length === 0 ? (
                  <p className="text-sm text-destructive">This sender has no approved templates. Sync its templates on the Connections page, then try again.</p>
                ) : (
                  <Select value={templateName} onValueChange={setTemplateName}>
                    <SelectTrigger id="cc-template" className="w-full"><SelectValue placeholder="Choose an approved template" /></SelectTrigger>
                    <SelectContent>{uniqueNames.map((x) => <SelectItem key={x.name} value={x.name}>{x.name} · {x.language}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </div>
              {t && format === "TEXT" && t.headerParamCount > 0 ? <div className="space-y-1.5"><Label htmlFor="cc-header">Header {"{{1}}"}</Label><TokenInput id="cc-header" value={headerText} onChange={setHeaderText} /></div> : null}
              {t && isMedia ? <div className="space-y-1.5"><Label htmlFor="cc-media">Header {format.toLowerCase()} URL</Label><Input id="cc-media" type="url" value={mediaLink} onChange={(e) => setMediaLink(e.target.value)} placeholder="https://…" /></div> : null}
              {t && namedKeys.length ? namedKeys.map((k) => <div key={k} className="space-y-1.5"><Label htmlFor={`cc-n-${k}`}><code>{`{{${k}}}`}</code></Label><TokenInput id={`cc-n-${k}`} value={named[k] ?? ""} onChange={(v) => setNamed((s) => ({ ...s, [k]: v }))} /></div>)
                : t ? Array.from({ length: t.bodyParamCount }).map((_, i) => (
                  <div key={i} className="space-y-1.5"><Label htmlFor={`cc-b-${i}`}><code>{`{{${i + 1}}}`}</code></Label><TokenInput id={`cc-b-${i}`} value={bodyParams[i] ?? ""} onChange={(v) => setBodyParams((s) => { const n = [...s]; while (n.length <= i) n.push(""); n[i] = v; return n; })} /></div>
                )) : null}
              {t?.buttons.filter((b) => b.has_param).map((b) => (
                <div key={b.index} className="space-y-1.5"><Label htmlFor={`cc-btn-${b.index}`}>{b.text ?? `Button ${b.index + 1}`} · {b.type.toLowerCase()}</Label><TokenInput id={`cc-btn-${b.index}`} value={buttonParams[b.index] ?? ""} onChange={(v) => setButtonParams((s) => ({ ...s, [b.index]: v }))} /></div>
              ))}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="cc-sched">Schedule</Label>
                  <Select value={scheduleType} onValueChange={(v) => setScheduleType(v as typeof scheduleType)}>
                    <SelectTrigger id="cc-sched" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="immediate">Send now</SelectItem><SelectItem value="scheduled">At a time (IST)</SelectItem></SelectContent>
                  </Select>
                </div>
                {scheduleType === "scheduled" ? <div className="space-y-1.5"><Label htmlFor="cc-at">Start at (IST)</Label><Input id="cc-at" type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} /></div> : null}
              </div>
            </div>
            <div className="sm:col-span-2">
              {t ? <WhatsAppBubble headerFormat={t.headerFormat} headerText={t.headerText} headerMediaUrl={mediaLink || null} body={t.bodyText} footer={t.footerText} buttons={t.buttons} /> : <div className="flex h-40 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">Template preview</div>}
            </div>
          </div>
        )}
        {create.isError ? <ProblemError error={create.error} compact /> : null}
        {assigned.length > 0 && missing.length ? <p className="text-sm text-muted-foreground">Still needed: {missing.join(", ")}.</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>Cancel</Button>
          <Button onClick={submit} disabled={!complete || create.isPending || assigned.length === 0}>{create.isPending ? <Loader2 className="size-4 animate-spin" /> : <Megaphone className="size-4" />} Create {assigned.length} campaign{assigned.length === 1 ? "" : "s"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
