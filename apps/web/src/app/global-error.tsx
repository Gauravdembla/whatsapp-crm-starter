"use client";

import "./globals.css";
import { PageCrash } from "@/components/page-crash";
import { TooltipProvider } from "@/components/ui/tooltip";

/** Replaces the root layout when it fails, so it brings its own document and the one provider it needs. */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body className="flex min-h-svh items-center justify-center p-6 font-sans antialiased">
        <TooltipProvider>
          <PageCrash {...props} />
        </TooltipProvider>
      </body>
    </html>
  );
}
