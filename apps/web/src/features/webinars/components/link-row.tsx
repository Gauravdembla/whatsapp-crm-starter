import { ExternalLink } from "lucide-react";
import { CopyButton } from "@/components/copy-button";

/** One labelled link with open + copy, used by the current-webinar card. */
export function LinkRow({ label, href }: { label: string; href: string | null }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-sm">
      <span className="w-28 shrink-0 text-xs text-muted-foreground">{label}</span>
      {href ? (
        <>
          <a href={href} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-primary underline-offset-4 hover:underline" title={href}>
            {href}
          </a>
          <a href={href} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" aria-label={`Open ${label}`}>
            <ExternalLink className="size-3.5" />
          </a>
          <CopyButton value={href} label={`Copy ${label}`} />
        </>
      ) : (
        <span className="text-muted-foreground">—</span>
      )}
    </div>
  );
}
