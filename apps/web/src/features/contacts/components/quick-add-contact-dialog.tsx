"use client";

import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CONTACT_LIFECYCLES } from "@aoe/shared";
import { ChevronDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { ContactLifecycle } from "@/lib/api/dto";
import { isApiError } from "@/lib/api/problem";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCreateContact } from "../hooks";
import { useCustomFields } from "../reference";
import { CustomFieldsForm, cleanCustomValues, type CustomValues } from "./custom-field-input";
import { LIFECYCLE_LABEL } from "./lifecycle-badge";
import { TagPicker } from "./tag-picker";

const schema = z
  .object({
    name: z.string().trim().max(200),
    phone: z.string().trim().max(40),
    whatsapp: z.string().trim().max(40),
    email: z.string().trim().max(320),
    lifecycle: z.enum(CONTACT_LIFECYCLES),
  })
  .refine((v) => v.phone || v.email, { message: "A phone number or an email is required", path: ["phone"] })
  .refine((v) => !v.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email), { message: "Enter a valid email", path: ["email"] });
type Values = z.infer<typeof schema>;

interface QuickAddContactDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultLifecycle?: ContactLifecycle;
}

export function QuickAddContactDialog({ open, onOpenChange, defaultLifecycle = "lead" }: QuickAddContactDialogProps) {
  const create = useCreateContact();
  const defs = useCustomFields();
  const [tags, setTags] = useState<string[]>([]);
  const [customValues, setCustomValues] = useState<CustomValues>({});
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: "", phone: "", whatsapp: "", email: "", lifecycle: defaultLifecycle } });
  const { errors } = form.formState;
  const existingId = isApiError(create.error, 409) ? (create.error.problem.details as { existingId?: string } | undefined)?.existingId : undefined;

  const close = (o: boolean) => {
    if (!o) {
      form.reset({ name: "", phone: "", whatsapp: "", email: "", lifecycle: defaultLifecycle });
      setTags([]);
      setCustomValues({});
      create.reset();
    }
    onOpenChange(o);
  };

  const onSubmit = form.handleSubmit(async (v) => {
    try {
      const c = await create.mutateAsync({
        body: {
          name: v.name || null, phone: v.phone || null, whatsapp: v.whatsapp || null, email: v.email || null, lifecycle: v.lifecycle,
          tags: tags.length ? tags : undefined, customFields: Object.keys(cleanCustomValues(customValues)).length ? cleanCustomValues(customValues) : undefined,
        },
      });
      toast.success("Contact added", { action: { label: "Open", onClick: () => window.location.assign(`/contacts/${c.id}`) } });
      close(false);
    } catch {
      /* ProblemError below */
    }
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>Add a contact</DialogTitle>
            <DialogDescription>Phone numbers are saved in one standard format and emails in lowercase.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="qa-name">Name</Label>
              <Input id="qa-name" autoFocus {...form.register("name")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="qa-phone">Phone</Label>
              <Input id="qa-phone" type="tel" placeholder="98765 43210" aria-invalid={Boolean(errors.phone)} {...form.register("phone")} />
              {errors.phone ? <p className="text-xs text-destructive">{errors.phone.message}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="qa-whatsapp">WhatsApp (if different)</Label>
              <Input id="qa-whatsapp" type="tel" {...form.register("whatsapp")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="qa-email">Email</Label>
              <Input id="qa-email" type="email" aria-invalid={Boolean(errors.email)} {...form.register("email")} />
              {errors.email ? <p className="text-xs text-destructive">{errors.email.message}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="qa-lifecycle">Lifecycle</Label>
              <Select value={form.watch("lifecycle")} onValueChange={(v) => form.setValue("lifecycle", v as ContactLifecycle)}>
                <SelectTrigger id="qa-lifecycle" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CONTACT_LIFECYCLES.map((l) => (
                    <SelectItem key={l} value={l}>
                      {LIFECYCLE_LABEL[l]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Tags</Label>
              <TagPicker value={tags} onChange={setTags} />
            </div>
          </div>
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="group -ml-2">
                <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" /> Custom fields
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-3">
              <CustomFieldsForm defs={defs.data ?? []} error={defs.error} values={customValues} onChange={setCustomValues} idPrefix="qa-cf" />
            </CollapsibleContent>
          </Collapsible>
          {create.isError ? (
            <div className="space-y-1">
              <ProblemError error={create.error} compact />
              {existingId ? (
                <Link href={`/contacts/${existingId}`} className="text-xs underline">
                  Open the existing contact
                </Link>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)} disabled={create.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Add contact
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
