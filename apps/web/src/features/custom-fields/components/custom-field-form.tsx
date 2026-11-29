"use client";

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CUSTOM_FIELD_TYPES } from "@aoe/shared";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { CustomFieldDto, CustomFieldType } from "@/lib/api/dto";
import { useCreateCustomField, usePatchCustomField } from "@/features/custom-fields/hooks";
import { FIELD_TYPE_LABELS, previewKey } from "@/features/custom-fields/constants";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

const schema = z.object({
  label: z.string().trim().min(1, "Label is required").max(120),
  description: z.string().trim().max(1000),
  type: z.enum(CUSTOM_FIELD_TYPES),
  showInTable: z.boolean(),
  isSensitive: z.boolean(),
  options: z.string(),
  position: z.number().int().min(0),
});
type Values = z.infer<typeof schema>;

const toValues = (f: CustomFieldDto | null): Values => ({
  label: f?.label ?? "",
  description: f?.description ?? "",
  type: f?.type ?? "string",
  showInTable: f?.showInTable ?? false,
  isSensitive: f?.isSensitive ?? false,
  options: f?.options?.join("\n") ?? "",
  position: f?.position ?? 0,
});

interface CustomFieldFormProps {
  field: CustomFieldDto | null;
  onDone: () => void;
  onCancel: () => void;
  /** `open` resets the form when the host dialog/sheet re-opens. */
  open: boolean;
}

export function CustomFieldForm({ field, onDone, onCancel, open }: CustomFieldFormProps) {
  const create = useCreateCustomField();
  const patch = usePatchCustomField();
  const mutation = field ? patch : create;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: toValues(field) });
  const { errors } = form.formState;
  const [label, type, showInTable, isSensitive] = form.watch(["label", "type", "showInTable", "isSensitive"]);
  const typeLocked = field?.storage === "column";

  useEffect(() => {
    if (open) {
      form.reset(toValues(field));
      create.reset();
      patch.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, field?.id, field?.updatedAt]);

  const onSubmit = form.handleSubmit(async (v) => {
    const options = v.type === "string" ? v.options.split("\n").map((s) => s.trim()).filter(Boolean) : [];
    const body = { label: v.label, description: v.description || null, type: v.type, showInTable: v.showInTable, isSensitive: v.isSensitive, options: options.length ? options : null };
    try {
      if (field) await patch.mutateAsync({ id: field.id, body: { ...body, position: v.position } });
      else await create.mutateAsync(body);
      toast.success(field ? `Saved ${v.label}` : `Created ${v.label}`);
      onDone();
    } catch {
      /* rendered below */
    }
  });

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="cf-label">Label</Label>
        <Input id="cf-label" autoFocus placeholder="Lead Source" aria-invalid={Boolean(errors.label)} {...form.register("label")} />
        {errors.label ? <p className="text-xs text-destructive">{errors.label.message}</p> : null}
        <p className="text-xs text-muted-foreground">
          Key: <code className="rounded bg-muted px-1 font-mono">{field ? field.key : previewKey(label) || "…"}</code> — short name used by imports and integrations (n8n, Flowmattic)
          {field ? ". It never changes." : "."}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="cf-type">Type</Label>
          <Select value={type} onValueChange={(v) => form.setValue("type", v as CustomFieldType)} disabled={typeLocked}>
            <SelectTrigger id="cf-type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CUSTOM_FIELD_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {FIELD_TYPE_LABELS[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {typeLocked ? <p className="text-xs text-muted-foreground">Standard fields keep their type.</p> : field ? <p className="text-xs text-muted-foreground">Type can only change while no contact holds a value.</p> : null}
        </div>
        {field ? (
          <div className="space-y-1.5">
            <Label htmlFor="cf-position">Position</Label>
            <Input id="cf-position" type="number" min={0} {...form.register("position", { valueAsNumber: true })} />
          </div>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cf-desc">Description (optional)</Label>
        <Textarea id="cf-desc" rows={2} placeholder="Shown as help text in contact forms" {...form.register("description")} />
      </div>
      {type === "string" ? (
        <div className="space-y-1.5">
          <Label htmlFor="cf-options">Allowed values (optional, one per line)</Label>
          <Textarea id="cf-options" rows={3} placeholder={"Facebook\nGoogle\nReferral"} className="font-mono text-xs" {...form.register("options")} />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <div className="flex items-center gap-2">
          <Switch id="cf-table" checked={showInTable} onCheckedChange={(c) => form.setValue("showInTable", c)} />
          <Label htmlFor="cf-table" className="font-normal">
            Show in contacts table
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <Switch id="cf-sensitive" checked={isSensitive} onCheckedChange={(c) => form.setValue("isSensitive", c)} />
          <Label htmlFor="cf-sensitive" className="font-normal">
            Sensitive (masked in exports and logs)
          </Label>
        </div>
      </div>
      {mutation.isError ? <ProblemError error={mutation.error} compact /> : null}
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null} {field ? "Save changes" : "Create field"}
        </Button>
      </div>
    </form>
  );
}
