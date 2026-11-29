"use client";

import { Loader2, Tag } from "lucide-react";
import type { TagPrefixFormat } from "@/lib/api/dto";
import { useTagPreview } from "@/features/webinars/hooks";
import { errorMessage } from "@/lib/api/problem";
import { cn } from "@/lib/utils";

interface TagPreviewProps {
  prefixFormat: TagPrefixFormat;
  content: string;
  suffix: string;
  /** ISO instant, or null when no date is chosen yet. */
  startsAt: string | null;
  className?: string;
  /** Table-cell rendering: no box, no "Preview" label. */
  compact?: boolean;
}

/** Calls `/webinar-tag-rules/preview` and renders the resulting tag inline. */
export function TagPreview({ prefixFormat, content, suffix, startsAt, className, compact }: TagPreviewProps) {
  const q = useTagPreview({ prefixFormat, content, suffix, startsAt });
  const staticTag = [content, suffix].filter(Boolean).join("-");
  const value = startsAt ? q.data?.tag : staticTag;
  return (
    <div className={cn("flex min-w-0 items-center gap-2 text-sm", !compact && "rounded-md border border-dashed bg-muted/40 px-3 py-2", className)}>
      {compact ? null : <Tag className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
      {compact ? null : <span className="text-xs text-muted-foreground">Preview</span>}
      {q.isFetching ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden /> : null}
      {q.isError ? (
        <span className="truncate text-xs text-destructive">{errorMessage(q.error)}</span>
      ) : value ? (
        <code className="min-w-0 truncate rounded bg-background px-1.5 py-0.5 font-mono text-xs">{value}</code>
      ) : (
        <span className="text-xs text-muted-foreground">{startsAt ? "…" : prefixFormat ? "Pick a start time to see the date prefix" : "Empty tag"}</span>
      )}
    </div>
  );
}
