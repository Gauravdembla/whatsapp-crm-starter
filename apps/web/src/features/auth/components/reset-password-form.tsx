"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CheckCircle2, Loader2 } from "lucide-react";
import { authApi } from "@/features/auth/api";
import { errorMessage } from "@/lib/api/problem";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/password-input";
import { ProblemError } from "@/components/problem-error";

const schema = z
  .object({
    password: z.string().min(8, "At least 8 characters"),
    confirm: z.string().min(1, "Type it again"),
  })
  .refine((v) => v.password === v.confirm, { message: "The two passwords do not match", path: ["confirm"] });
type Values = z.infer<typeof schema>;

/** Sets a new password from a reset link. The token is single use and expires after 30 minutes. */
export function ResetPasswordForm() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { password: "", confirm: "" } });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await authApi.resetPassword({ token, password: values.password });
      setDone(true);
      setTimeout(() => router.replace("/login"), 2500);
    } catch (e) {
      setError(e);
    }
  });

  if (!token) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>That link is incomplete</CardTitle>
          <CardDescription>It is missing its token, so there is nothing to reset.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild className="w-full">
            <Link href="/forgot-password">Ask for a new link</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (done) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CheckCircle2 className="size-5 text-emerald-600" aria-hidden />
            Password changed
          </CardTitle>
          <CardDescription>Taking you to the sign-in page. Your other sessions have been signed out.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild className="w-full">
            <Link href="/login">Sign in</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Choose a new password</CardTitle>
        <CardDescription>At least 8 characters. The link works once and expires 30 minutes after it was sent.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="rp-password">New password</Label>
            <PasswordInput what="new password" id="rp-password" autoComplete="new-password" autoFocus aria-invalid={Boolean(errors.password)} {...form.register("password")} />
            {errors.password ? <p className="text-destructive text-xs">{errors.password.message}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rp-confirm">Type it again</Label>
            <PasswordInput what="confirmation" id="rp-confirm" autoComplete="new-password" aria-invalid={Boolean(errors.confirm)} {...form.register("confirm")} />
            {errors.confirm ? <p className="text-destructive text-xs">{errors.confirm.message}</p> : null}
          </div>
          {error ? <ProblemError error={error} compact /> : null}
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}Set password
          </Button>
          <p className="text-muted-foreground text-center text-xs">
            Link expired? <Link href="/forgot-password" className="underline">Ask for another</Link>.
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

/** Asks for a reset link. Answers the same either way, so it cannot be used to find out who has an account. */
export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const form = useForm<{ email: string }>({
    resolver: zodResolver(z.object({ email: z.email("Enter a valid email address") })),
    defaultValues: { email: "" },
  });

  const onSubmit = form.handleSubmit(async ({ email }) => {
    setError(null);
    try {
      await authApi.forgotPassword(email);
      setSent(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  });

  if (sent) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Check your email</CardTitle>
          <CardDescription>
            If that address has an account, a reset link is on its way. It works once and expires in 30 minutes.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline" className="w-full">
            <Link href="/login">Back to sign in</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Reset your password</CardTitle>
        <CardDescription>We will email you a link to set a new one.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="fp-email">Email</Label>
            <Input id="fp-email" type="email" autoComplete="email" autoFocus aria-invalid={Boolean(form.formState.errors.email)} {...form.register("email")} />
            {form.formState.errors.email ? <p className="text-destructive text-xs">{form.formState.errors.email.message}</p> : null}
          </div>
          {error ? <p className="text-destructive text-sm">{String(error)}</p> : null}
          <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}Email me a link
          </Button>
          <p className="text-muted-foreground text-center text-xs">
            <Link href="/login" className="underline">Back to sign in</Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
