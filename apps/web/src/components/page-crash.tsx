"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Home, RefreshCw, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/copy-button";
import { isStaleChunk } from "@/components/chunk-recovery";
import { ApiError, explainError } from "@/lib/api/problem";

interface PageCrashProps {
  error: Error & { digest?: string };
  reset: () => void;
}

function crashDetails(error: PageCrashProps["error"]) {
  const lines = [`Page: ${window.location.pathname}`, `Time: ${new Date().toISOString()}`, `Error: ${error.name}: ${error.message}`];
  if (error.digest) lines.push(`Digest: ${error.digest}`);
  if (error instanceof ApiError && error.problem.requestId) lines.push(`Request: ${error.problem.requestId}`);
  return lines.join("\n");
}

/**
 * Shown in place of a page that threw while rendering, instead of Next's "Application error: see the
 * browser console". Says what happened in plain words and carries the details for the CRM team.
 */
export function PageCrash({ error, reset }: PageCrashProps) {
  const [details, setDetails] = useState("");
  useEffect(() => {
    console.error(error);
    setDetails(crashDetails(error));
  }, [error]);

  const stale = isStaleChunk(`${error.name} ${error.message}`);
  const explained = error instanceof ApiError ? explainError(error) : undefined;

  return (
    <div role="alert" className="mx-auto flex max-w-lg flex-col items-center rounded-lg border border-dashed px-6 py-12 text-center">
      <div className="mb-4 flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <AlertTriangle className="size-5" aria-hidden />
      </div>
      <h2 className="text-base font-medium">{stale ? "The dashboard was updated" : explained?.title ?? "This page stopped working"}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {stale
          ? "A newer version of the dashboard is live. Reload the page to get it — anything you had not saved on this page will need to be entered again."
          : explained?.message ?? "Something on this page broke while it was being shown. Try again; if it happens again, copy the details below and send them to the CRM team."}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {stale ? null : (
          <Button onClick={reset}>
            <RotateCcw className="size-4" aria-hidden /> Try again
          </Button>
        )}
        <Button variant={stale ? "default" : "outline"} onClick={() => window.location.reload()}>
          <RefreshCw className="size-4" aria-hidden /> Reload page
        </Button>
        <Button variant="ghost" onClick={() => window.location.assign("/")}>
          <Home className="size-4" aria-hidden /> Overview
        </Button>
      </div>
      {stale || !details ? null : (
        <details className="mt-6 w-full text-left text-xs">
          <summary className="cursor-pointer text-muted-foreground">Details for the CRM team</summary>
          <div className="mt-2 flex items-start gap-1 rounded-md bg-muted p-2">
            <pre className="min-w-0 flex-1 font-mono break-words whitespace-pre-wrap">{details}</pre>
            <CopyButton value={details} label="Copy details" />
          </div>
        </details>
      )}
    </div>
  );
}
