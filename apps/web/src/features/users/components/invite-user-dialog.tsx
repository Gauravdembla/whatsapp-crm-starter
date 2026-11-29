"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { USER_ROLES } from "@aoe/shared";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { CreateUserResponse } from "@/lib/api/dto";
import { useCreateUser } from "@/features/users/hooks";
import { ProblemError } from "@/components/problem-error";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

const schema = z.object({
  email: z.email("Enter a valid email address"),
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().max(100).optional(),
  phone: z.string().trim().optional(),
  role: z.enum(USER_ROLES),
});
type Values = z.infer<typeof schema>;

const ROLE_HELP: Record<Values["role"], string> = {
  admin: "Full access, including team, API keys and integrations.",
  manager: "Contacts, campaigns, connections and team visibility.",
  agent: "Day-to-day contact and campaign work.",
};

export function InviteUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const create = useCreateUser();
  const [created, setCreated] = useState<CreateUserResponse | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", firstName: "", lastName: "", phone: "", role: "agent" } });
  const { errors } = form.formState;
  const role = form.watch("role");

  const close = (o: boolean) => {
    if (!o) {
      form.reset();
      create.reset();
      setCreated(null);
    }
    onOpenChange(o);
  };

  const onSubmit = form.handleSubmit(async (v) => {
    try {
      const r = await create.mutateAsync({ email: v.email, firstName: v.firstName, lastName: v.lastName || undefined, phone: v.phone || undefined, role: v.role });
      setCreated(r);
      toast.success(`Invited ${r.email}`);
    } catch {
      /* rendered by ProblemError */
    }
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>User created</DialogTitle>
              <DialogDescription>{created.email} can sign in now. A password-reset email was sent if mail is configured.</DialogDescription>
            </DialogHeader>
            {created.temporaryPassword ? (
              <Alert>
                <AlertTitle>Temporary password — shown once</AlertTitle>
                <AlertDescription>
                  <div className="mt-1 flex items-center gap-2">
                    <code className="rounded bg-muted px-2 py-1 font-mono text-sm select-all">{created.temporaryPassword}</code>
                    <CopyButton value={created.temporaryPassword} label="Copy password" />
                  </div>
                  <p className="mt-1 text-xs">Share it securely and ask them to change it after first login.</p>
                </AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <Button onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <DialogHeader>
              <DialogTitle>Invite a team member</DialogTitle>
              <DialogDescription>They get a temporary password you can share, plus a reset email when mail is configured.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="inv-first">First name</Label>
                <Input id="inv-first" autoFocus aria-invalid={Boolean(errors.firstName)} {...form.register("firstName")} />
                {errors.firstName ? <p className="text-xs text-destructive">{errors.firstName.message}</p> : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="inv-last">Last name</Label>
                <Input id="inv-last" {...form.register("lastName")} />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="inv-email">Email</Label>
              <Input id="inv-email" type="email" autoComplete="off" aria-invalid={Boolean(errors.email)} {...form.register("email")} />
              {errors.email ? <p className="text-xs text-destructive">{errors.email.message}</p> : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="inv-phone">Phone (optional)</Label>
              <Input id="inv-phone" type="tel" placeholder="+91 98765 43210" {...form.register("phone")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="inv-role">Role</Label>
              <Select value={role} onValueChange={(v) => form.setValue("role", v as Values["role"])}>
                <SelectTrigger id="inv-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {USER_ROLES.map((r) => (
                    <SelectItem key={r} value={r} className="capitalize">
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{ROLE_HELP[role]}</p>
            </div>
            {create.isError ? <ProblemError error={create.error} compact /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)} disabled={create.isPending}>
                Cancel
              </Button>
              <Button type="submit" disabled={create.isPending}>
                {create.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Create user
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
