"use client";

import { useEffect, useState } from "react";
import { SecretReveal } from "@/components/secret-reveal";
import { CopyButton } from "@/components/copy-button";

/** One-time display of a freshly created or rotated key plus a copy-paste usage snippet. */
export function ApiKeyReveal({ apiKey, name }: { apiKey: string; name: string }) {
  const [origin, setOrigin] = useState("https://<your-crm-host>");
  useEffect(() => setOrigin(window.location.origin), []);
  const snippet = `curl "${origin}/v1/webinars/current?programCode=AOE" \\\n  -H "x-api-key: ${apiKey}"`;
  return (
    <SecretReveal title={`API key for ${name}`} value={apiKey} description="Store it in your integration now; only the prefix is kept on our side.">
      <div className="mt-3">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-xs font-medium">Usage</span>
          <CopyButton value={snippet} label="Copy snippet" />
        </div>
        <pre className="overflow-x-auto rounded bg-muted p-2 font-mono text-[11px] leading-relaxed">{snippet}</pre>
        <p className="mt-1 text-xs text-muted-foreground">
          Base URL <code className="font-mono">{origin}/v1</code> · header <code className="font-mono">x-api-key</code> · JSON in and out · errors are RFC 7807 problem+json.
        </p>
      </div>
    </SecretReveal>
  );
}
