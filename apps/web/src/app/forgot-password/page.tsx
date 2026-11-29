import type { Metadata } from "next";
import { Suspense } from "react";
import { Brand } from "@/components/app-shell/brand";
import { ForgotPasswordForm } from "@/features/auth/components/reset-password-form";

export const metadata: Metadata = { title: "Reset your password" };

export default function Page() {
  return (
    <div className="bg-muted/40 flex min-h-svh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex justify-center">
          <Brand />
        </div>
        <Suspense>
          <ForgotPasswordForm />
        </Suspense>
      </div>
    </div>
  );
}
