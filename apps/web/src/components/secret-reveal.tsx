"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { CopyButton } from "@/components/copy-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

interface SecretRevealProps {
  title: string;
  value: string;
  description?: React.ReactNode;
  /** Extra content under the secret, e.g. a usage snippet. */
  children?: React.ReactNode;
}

/** Shows a one-time secret (API key, webhook signing secret) with copy and show/hide. */
export function SecretReveal({ title, value, description, children }: SecretRevealProps) {
  const [visible, setVisible] = useState(true);
  const masked = `${value.slice(0, 12)}${"•".repeat(Math.max(8, Math.min(24, value.length - 12)))}`;
  return (
    <Alert>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {description ? <p className="text-xs">{description}</p> : null}
        <div className="mt-2 flex w-full min-w-0 items-center gap-1">
          <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1.5 font-mono text-sm select-all" title={visible ? value : undefined}>
            {visible ? value : masked}
          </code>
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => setVisible((v) => !v)} aria-label={visible ? "Hide secret" : "Show secret"}>
            {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </Button>
          <CopyButton value={value} label={`Copy ${title.toLowerCase()}`} />
        </div>
        {children}
      </AlertDescription>
    </Alert>
  );
}
