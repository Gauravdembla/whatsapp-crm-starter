"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { TagPrefixFormat, TagRuleDto } from "@/lib/api/dto";
import { fromIstLocalInput, toIstLocalInput } from "@/lib/format/ist";
import { useCreateTagRule, usePatchTagRule } from "@/features/webinars/hooks";
import { PREFIX_FORMAT_LABELS, TAG_PREFIX_FORMATS } from "@/features/webinars/constants";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { TagPreview } from "./tag-preview";

const schema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  prefixFormat: z.enum(TAG_PREFIX_FORMATS as [TagPrefixFormat, ...TagPrefixFormat[]]),
  content: z.string().trim().max(100),
  suffix: z.string().trim().max(100),
  isDefault: z.boolean(),
});
type Values = z.infer<typeof schema>;

const toValues = (r: TagRuleDto | null): Values => ({
  name: r?.name ?? "",
  prefixFormat: (r?.prefixFormat ?? "ddmmmyyyy") as TagPrefixFormat,
  content: r?.content ?? "",
  suffix: r?.suffix ?? "",
  isDefault: r?.isDefault ?? false,
});

interface TagRuleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rule: TagRuleDto | null;
}

export function TagRuleDialog({ open, onOpenChange, rule }: TagRuleDialogProps) {
  const create = useCreateTagRule();
  const patch = usePatchTagRule();
  const mutation = rule ? patch : create;
  const [sampleAt, setSampleAt] = useState(() => toIstLocalInput(new Date().toISOString()));
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: toValues(rule) });
  const { errors } = form.formState;
  const [prefixFormat, content, suffix, isDefault] = form.watch(["prefixFormat", "content", "suffix", "isDefault"]);

  useEffect(() => {
    if (open) {
      form.reset(toValues(rule));
      create.reset();
      patch.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rule?.id, rule?.updatedAt]);

  const onSubmit = form.handleSubmit(async (v) => {
    try {
      if (rule) await patch.mutateAsync({ id: rule.id, body: v });
      else await create.mutateAsync(v);
      toast.success(rule ? `Saved ${v.name}` : `Created ${v.name}`);
      onOpenChange(false);
    } catch {
      /* rendered below */
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{rule ? `Edit ${rule.name}` : "New tag rule"}</DialogTitle>
            <DialogDescription>Tags are built as prefix-content-suffix; the prefix is derived from the webinar start time in IST.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="tr-name">Name</Label>
            <Input id="tr-name" autoFocus aria-invalid={Boolean(errors.name)} {...form.register("name")} />
            {errors.name ? <p className="text-xs text-destructive">{errors.name.message}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tr-prefix">Date prefix</Label>
            <Select value={prefixFormat} onValueChange={(v) => form.setValue("prefixFormat", v as TagPrefixFormat)}>
              <SelectTrigger id="tr-prefix" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TAG_PREFIX_FORMATS.map((f) => (
                  <SelectItem key={f || "none"} value={f}>
                    <span className="font-mono text-xs">{PREFIX_FORMAT_LABELS[f].label}</span>
                    <span className="ml-2 text-xs text-muted-foreground">{PREFIX_FORMAT_LABELS[f].example}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="tr-content">Content</Label>
              <Input id="tr-content" placeholder="AOE" {...form.register("content")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tr-suffix">Suffix</Label>
              <Input id="tr-suffix" placeholder="WEBINAR" {...form.register("suffix")} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tr-sample">Preview for a start time (IST)</Label>
            <Input id="tr-sample" type="datetime-local" value={sampleAt} onChange={(e) => setSampleAt(e.target.value)} />
            <TagPreview prefixFormat={prefixFormat} content={content} suffix={suffix} startsAt={fromIstLocalInput(sampleAt)} />
          </div>
          <div className="flex items-center gap-2">
            <Switch id="tr-default" checked={isDefault} onCheckedChange={(c) => form.setValue("isDefault", c)} />
            <Label htmlFor="tr-default" className="font-normal">
              Default rule for webinars without an explicit rule
            </Label>
          </div>
          {mutation.isError ? <ProblemError error={mutation.error} compact /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null} {rule ? "Save" : "Create rule"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
