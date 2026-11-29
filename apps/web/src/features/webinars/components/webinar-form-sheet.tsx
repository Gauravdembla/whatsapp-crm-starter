"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { CreateWebinarBody, TagPrefixFormat, WebinarDto } from "@/lib/api/dto";
import { fromIstLocalInput, toIstLocalInput } from "@/lib/format/ist";
import { useCreateWebinar, usePatchWebinar, useTagRules, useWebinars } from "@/features/webinars/hooks";
import { DEFAULT_RULE_VALUE } from "@/features/webinars/constants";
import { ProblemError } from "@/components/problem-error";
import { KeyValueEditor, recordToRows, rowsToRecord, type KeyValueRow } from "@/components/key-value-editor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { TagPreview } from "./tag-preview";

const NONE = "__none__";
const text = z.string().trim().max(2000);
const link = z.string().trim().max(2000).refine((v) => !v || /^https?:\/\//i.test(v), "Must start with http(s)://");

const schema = z.object({
  programCode: z.string().trim().min(1, "Program code is required").max(64),
  role: z.enum(["future", "current"]),
  programName: text,
  webinarId: text,
  eventType: text,
  duration: text,
  template: text,
  registrationLink: link,
  joiningLink: link,
  waGroupLink: link,
  waGroupName: text,
  startsAt: z.string(),
  tagRuleId: z.string(),
  tag: z.string().trim().max(200),
  tagLocked: z.boolean(),
  transitionAt: z.string(),
  successorId: z.string(),
});
type Values = z.infer<typeof schema>;

function toValues(w: WebinarDto | null): Values {
  return {
    programCode: w?.programCode ?? "",
    role: w?.role === "current" ? "current" : "future",
    programName: w?.programName ?? "",
    webinarId: w?.webinarId ?? "",
    eventType: w?.eventType ?? "",
    duration: w?.duration ?? "",
    template: w?.template ?? "",
    registrationLink: w?.registrationLink ?? "",
    joiningLink: w?.joiningLink ?? "",
    waGroupLink: w?.waGroupLink ?? "",
    waGroupName: w?.waGroupName ?? "",
    startsAt: toIstLocalInput(w?.startsAt as string | null),
    tagRuleId: w?.tagRuleId ?? DEFAULT_RULE_VALUE,
    tag: w?.tagLocked ? (w.tag ?? "") : "",
    tagLocked: w?.tagLocked ?? false,
    transitionAt: toIstLocalInput(w?.transitionAt as string | null),
    successorId: w?.successorId ?? NONE,
  };
}

const orNull = (s: string) => (s.trim() ? s.trim() : null);

function toBody(v: Values, custom: KeyValueRow[]): CreateWebinarBody {
  const override = v.tag.trim();
  return {
    programCode: v.programCode,
    role: v.role,
    programName: orNull(v.programName),
    webinarId: orNull(v.webinarId),
    eventType: orNull(v.eventType),
    duration: orNull(v.duration),
    template: orNull(v.template),
    registrationLink: orNull(v.registrationLink),
    joiningLink: orNull(v.joiningLink),
    waGroupLink: orNull(v.waGroupLink),
    waGroupName: orNull(v.waGroupName),
    startsAt: fromIstLocalInput(v.startsAt),
    tagRuleId: v.tagRuleId === DEFAULT_RULE_VALUE ? null : v.tagRuleId,
    tag: override || null,
    tagLocked: override ? v.tagLocked : false,
    transitionAt: fromIstLocalInput(v.transitionAt),
    successorId: v.successorId === NONE ? null : v.successorId,
    custom: rowsToRecord(custom),
  };
}

interface WebinarFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null creates a new webinar. */
  webinar: WebinarDto | null;
}

export function WebinarFormSheet({ open, onOpenChange, webinar }: WebinarFormSheetProps) {
  const create = useCreateWebinar();
  const patch = usePatchWebinar();
  const rules = useTagRules();
  const futures = useWebinars("future");
  const [custom, setCustom] = useState<KeyValueRow[]>([]);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: toValues(webinar) });
  const { errors } = form.formState;
  const mutation = webinar ? patch : create;

  useEffect(() => {
    if (open) {
      form.reset(toValues(webinar));
      setCustom(recordToRows(webinar?.custom));
      create.reset();
      patch.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, webinar?.id, webinar?.updatedAt]);

  const [startsAt, tagRuleId, tag, tagLocked, role, successorId] = form.watch(["startsAt", "tagRuleId", "tag", "tagLocked", "role", "successorId"]);
  const activeRule = useMemo(() => {
    const list = rules.data ?? [];
    return tagRuleId === DEFAULT_RULE_VALUE ? list.find((r) => r.isDefault) : list.find((r) => r.id === tagRuleId);
  }, [rules.data, tagRuleId]);
  const successorOptions = useMemo(() => (futures.data ?? []).filter((w) => w.id !== webinar?.id), [futures.data, webinar?.id]);

  const onSubmit = form.handleSubmit(async (v) => {
    const body = toBody(v, custom);
    try {
      if (webinar) {
        const { role, ...rest } = body;
        void role;
        await patch.mutateAsync({ id: webinar.id, body: rest });
        toast.success(`Saved ${body.programCode}`);
      } else {
        await create.mutateAsync(body);
        toast.success(`Created ${body.programCode} as ${body.role}`);
      }
      onOpenChange(false);
    } catch {
      /* rendered below */
    }
  });

  const field = (name: keyof Values, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`wf-${name}`}>{label}</Label>
      <Input id={`wf-${name}`} aria-invalid={Boolean(errors[name])} {...props} {...form.register(name)} />
      {errors[name] ? <p className="text-xs text-destructive">{errors[name]?.message as string}</p> : null}
    </div>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-xl">
        <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <SheetHeader>
            <SheetTitle>{webinar ? `Edit ${webinar.programCode}` : "New webinar"}</SheetTitle>
            <SheetDescription>Times are entered and shown in IST (Asia/Kolkata). Labels and the tag are derived from the start time.</SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {field("programCode", "Program code", { placeholder: "AOE", autoFocus: !webinar, disabled: webinar?.role === "current" })}
              {webinar ? (
                <div className="space-y-1.5">
                  <Label>Role</Label>
                  <Input value={webinar.role} disabled className="capitalize" />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="wf-role">Create as</Label>
                  <Select value={role} onValueChange={(v) => form.setValue("role", v as Values["role"])}>
                    <SelectTrigger id="wf-role" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="future">Future webinar</SelectItem>
                      <SelectItem value="current">Current webinar (tells connected tools)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            {field("programName", "Name", { placeholder: "Manifest Your Dream Life" })}
            <div className="grid gap-4 sm:grid-cols-3">
              {field("webinarId", "Webinar ID", { placeholder: "e.g. Zoom / platform id" })}
              {field("eventType", "Event type", { placeholder: "Webinar" })}
              {field("duration", "Duration", { placeholder: "90 mins" })}
            </div>
            {field("template", "Template", { placeholder: "WhatsApp template name" })}

            <Separator />
            <div className="grid gap-4 sm:grid-cols-2">
              {field("startsAt", "Starts at (IST)", { type: "datetime-local" })}
              {field("transitionAt", "Transition at (IST)", { type: "datetime-local" })}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wf-successor">Successor</Label>
              <Select value={successorId} onValueChange={(v) => form.setValue("successorId", v)}>
                <SelectTrigger id="wf-successor" className="w-full">
                  <SelectValue placeholder="None" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>None</SelectItem>
                  {successorOptions.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.programCode} · {w.programName ?? "Untitled"} {w.dateLabel ? `· ${w.dateLabel}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">At the transition time the successor becomes current and this webinar moves to past.</p>
              {futures.isError ? <ProblemError error={futures.error} compact className="pt-1" /> : null}
              {futures.isError ? <p className="text-xs text-destructive">Future webinars couldn&apos;t be loaded, so none can be picked as successor. Don&apos;t save a successor change until this loads.</p> : null}
            </div>

            <Separator />
            <div className="space-y-1.5">
              <Label htmlFor="wf-rule">Tag rule</Label>
              <Select value={tagRuleId} onValueChange={(v) => form.setValue("tagRuleId", v)}>
                <SelectTrigger id="wf-rule" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_RULE_VALUE}>Default rule</SelectItem>
                  {(rules.data ?? []).map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name}
                      {r.isDefault ? " (default)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {rules.isError ? <ProblemError error={rules.error} compact className="pt-1" /> : null}
              {rules.isError ? <p className="text-xs text-destructive">Tag rules couldn&apos;t be loaded, so the tag shown below may be wrong. Type the tag in &ldquo;Tag override&rdquo; or wait for this to load.</p> : null}
            </div>
            {!tag.trim() ? (
              <TagPreview
                prefixFormat={(activeRule?.prefixFormat ?? "") as TagPrefixFormat}
                content={activeRule?.content ?? ""}
                suffix={activeRule?.suffix ?? ""}
                startsAt={fromIstLocalInput(startsAt)}
              />
            ) : null}
            <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
              {field("tag", "Tag override", { placeholder: "Leave empty to use the rule" })}
              <div className="flex items-center gap-2 pb-2">
                <Switch id="wf-locked" checked={tagLocked} onCheckedChange={(c) => form.setValue("tagLocked", c)} disabled={!tag.trim()} />
                <Label htmlFor="wf-locked" className="font-normal">
                  Lock tag
                </Label>
              </div>
            </div>
            {tag.trim() && !tagLocked ? <p className="text-xs text-muted-foreground">Unlocked overrides are replaced by the rule the next time the start time changes.</p> : null}

            <Separator />
            <div className="grid gap-4 sm:grid-cols-2">
              {field("registrationLink", "Registration link", { type: "url", placeholder: "https://…" })}
              {field("joiningLink", "Joining link", { type: "url", placeholder: "https://…" })}
              {field("waGroupLink", "WhatsApp group link", { type: "url", placeholder: "https://chat.whatsapp.com/…" })}
              {field("waGroupName", "WhatsApp group name")}
            </div>

            <Separator />
            <div className="space-y-2">
              <Label>Custom fields</Label>
              <p className="text-xs text-muted-foreground">Extra details (name and value) that connected tools such as n8n and Flowmattic receive with the current webinar.</p>
              <KeyValueEditor rows={custom} onChange={setCustom} keyPlaceholder="key" valuePlaceholder="value" addLabel="Add field" />
            </div>

            {mutation.isError ? <ProblemError error={mutation.error} /> : null}
          </div>

          <SheetFooter className="flex-row justify-end border-t">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null} {webinar ? "Save changes" : "Create webinar"}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
