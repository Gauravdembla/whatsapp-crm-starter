"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useChangePassword } from "@/features/auth/hooks";
import { signOutLocally } from "@/lib/auth/refresh";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/password-input";

const schema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password"),
    newPassword: z.string().min(8, "At least 8 characters").max(200),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, { path: ["confirm"], message: "Passwords do not match" });
type Values = z.infer<typeof schema>;

export function ChangePasswordForm() {
  const change = useChangePassword();
  const qc = useQueryClient();
  const router = useRouter();
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { currentPassword: "", newPassword: "", confirm: "" } });
  const { errors } = form.formState;

  /** The API revokes every session (including this one) on password change, so we finish by signing in again. */
  const onSubmit = form.handleSubmit(async (v) => {
    try {
      await change.mutateAsync({ currentPassword: v.currentPassword, newPassword: v.newPassword });
    } catch {
      return;
    }
    form.reset();
    toast.success("Password changed. Please sign in again with your new password.");
    signOutLocally();
    qc.clear();
    router.replace("/login?next=%2Fsettings%2Fprofile");
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:max-w-md" noValidate>
      <div className="space-y-2">
        <Label htmlFor="pw-current">Current password</Label>
        <PasswordInput what="current password" id="pw-current" autoComplete="current-password" aria-invalid={Boolean(errors.currentPassword)} {...form.register("currentPassword")} />
        {errors.currentPassword ? <p className="text-xs text-destructive">{errors.currentPassword.message}</p> : null}
      </div>
      <div className="space-y-2">
        <Label htmlFor="pw-new">New password</Label>
        <PasswordInput what="new password" id="pw-new" autoComplete="new-password" aria-invalid={Boolean(errors.newPassword)} {...form.register("newPassword")} />
        {errors.newPassword ? <p className="text-xs text-destructive">{errors.newPassword.message}</p> : null}
      </div>
      <div className="space-y-2">
        <Label htmlFor="pw-confirm">Confirm new password</Label>
        <PasswordInput what="confirmation" id="pw-confirm" autoComplete="new-password" aria-invalid={Boolean(errors.confirm)} {...form.register("confirm")} />
        {errors.confirm ? <p className="text-xs text-destructive">{errors.confirm.message}</p> : null}
      </div>
      {change.isError ? <ProblemError error={change.error} compact /> : null}
      <div>
        <Button type="submit" disabled={change.isPending}>
          {change.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Update password
        </Button>
      </div>
    </form>
  );
}

