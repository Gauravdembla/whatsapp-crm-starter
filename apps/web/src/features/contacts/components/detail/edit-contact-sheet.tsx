"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CONTACT_LIFECYCLES } from "@aoe/shared";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { ContactDetailDto, ContactLifecycle } from "@/lib/api/dto";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { ApiError } from "@/lib/api/problem";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { usePatchContact } from "../../hooks";
import { useCustomFields } from "../../reference";
import { CustomFieldsForm, cleanCustomValues, type CustomValues } from "../custom-field-input";
import { LIFECYCLE_LABEL } from "../lifecycle-badge";

const schema = z.object({
  name: z.string().trim().max(200),
  phone: z.string().trim().max(40),
  whatsapp: z.string().trim().max(40),
  email: z.string().trim().max(320),
  lifecycle: z.enum(CONTACT_LIFECYCLES),
  personalisedAttachment: z.string().max(2000),
});
type Values = z.infer<typeof schema>;

const toValues = (c: ContactDetailDto): Values => ({
  name: c.name ?? "", phone: c.phone ?? "", whatsapp: c.whatsapp && c.whatsapp !== c.phone ? c.whatsapp : "", email: c.email ?? "", lifecycle: c.lifecycle, personalisedAttachment: c.personalisedAttachment ?? "",
});

/**
 * A save that fails because another contact already holds the phone or email is not a dead end:
 * the two records are the same person, so the message links to the other one and says to merge.
 */
function SaveProblem({ error }: { error: unknown }) {
  const problem = error instanceof ApiError ? error.problem : undefined;
  const existingId = (problem?.details as { existingId?: string } | undefined)?.existingId;
  if (problem?.title === "contact_exists" && existingId) {
    return (
      <p role="alert" className="text-destructive flex flex-1 items-start gap-1.5 text-sm">
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          {problem.detail ?? "Another contact already uses this"} —{" "}
          <Link href={`/contacts/${existingId}`} className="underline">open that contact</Link> and merge them.
        </span>
      </p>
    );
  }
  return <ProblemError error={error} compact className="flex-1" />;
}

/** Inline edit of the core fields plus every custom field; only changed keys are patched. */
export function EditContactSheet({ contact, open, onOpenChange }: { contact: ContactDetailDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  const patch = usePatchContact(contact.id);
  const defs = useCustomFields();
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: toValues(contact) });
  const [custom, setCustom] = useState<CustomValues>({});

  useEffect(() => {
    if (open) {
      form.reset(toValues(contact));
      setCustom({ ...contact.customFields });
      patch.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contact]);

  const onSubmit = form.handleSubmit(async (v) => {
    const initial = toValues(contact);
    const body: Parameters<typeof patch.mutateAsync>[0] = {};
    if (v.name !== initial.name) body.name = v.name || null;
    if (v.phone !== initial.phone) body.phone = v.phone || null;
    if (v.whatsapp !== initial.whatsapp) body.whatsapp = v.whatsapp || null;
    if (v.email !== initial.email) body.email = v.email || null;
    if (v.lifecycle !== initial.lifecycle) body.lifecycle = v.lifecycle;
    if (v.personalisedAttachment !== initial.personalisedAttachment) body.personalisedAttachment = v.personalisedAttachment || null;
    const changed = Object.fromEntries(Object.entries(cleanCustomValues(custom)).filter(([k, val]) => (contact.customFields[k] ?? null) !== val));
    if (Object.keys(changed).length) body.customFields = changed;
    if (!Object.keys(body).length) {
      onOpenChange(false);
      return;
    }
    try {
      await patch.mutateAsync(body);
      toast.success("Contact updated");
      onOpenChange(false);
    } catch {
      /* ProblemError */
    }
  });

  const promoted = (defs.data ?? []).filter((d) => d.storage === "column");
  const other = (defs.data ?? []).filter((d) => d.storage !== "column");

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col sm:max-w-2xl">
        <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <SheetHeader>
            <SheetTitle>Edit contact</SheetTitle>
            <SheetDescription>Phones are normalised on save; sensitive fields stay masked unless you type a new value.</SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-6 overflow-y-auto px-4 pb-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="ec-name">Name</Label>
                <Input id="ec-name" {...form.register("name")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ec-phone">Phone</Label>
                <Input id="ec-phone" type="tel" {...form.register("phone")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ec-whatsapp">WhatsApp (if different)</Label>
                <Input id="ec-whatsapp" type="tel" {...form.register("whatsapp")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ec-email">Email</Label>
                <Input id="ec-email" type="email" {...form.register("email")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ec-lifecycle">Lifecycle</Label>
                <Select value={form.watch("lifecycle")} onValueChange={(v) => form.setValue("lifecycle", v as ContactLifecycle)}>
                  <SelectTrigger id="ec-lifecycle" className="w-full">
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
                <Label htmlFor="ec-attachment">Personalised attachment URL</Label>
                <Textarea id="ec-attachment" rows={2} {...form.register("personalisedAttachment")} />
              </div>
            </div>
            <Separator />
            <section className="space-y-3">
              <h3 className="text-sm font-medium">Attribution</h3>
              <CustomFieldsForm defs={promoted} error={defs.error} values={custom} onChange={setCustom} idPrefix="ec-cf" />
            </section>
            {defs.isError ? null : (
              <>
                <Separator />
                <section className="space-y-3">
                  <h3 className="text-sm font-medium">Other custom fields</h3>
                  <CustomFieldsForm defs={other} values={custom} onChange={setCustom} idPrefix="ec-cf2" />
                </section>
              </>
            )}
          </div>
          <SheetFooter className="flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-end">
            {patch.isError ? <SaveProblem error={patch.error} /> : null}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={patch.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={patch.isPending}>
              {patch.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Save changes
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
