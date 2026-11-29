import type { Metadata } from "next";
import { Suspense } from "react";
import { Brand } from "@/components/app-shell/brand";
import { LoginForm } from "@/features/auth/components/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex justify-center">
          <Brand />
        </div>
        <Suspense>
          <LoginForm />
        </Suspense>
        <p className="text-center text-xs text-muted-foreground">Access is by invitation. Ask an admin if you need an account.</p>
      </div>
    </div>
  );
}
