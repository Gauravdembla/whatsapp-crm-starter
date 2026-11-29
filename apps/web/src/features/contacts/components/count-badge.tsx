"use client";

import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatCount } from "@/components/stat-tile";

interface CountBadgeProps {
  count: number | null | undefined;
  isExact: boolean;
  isFetching?: boolean;
}

/** `≈ 1,996,300` when the API returned a planner estimate; exact numbers render without the tilde. */
export function CountBadge({ count, isExact, isFetching }: CountBadgeProps) {
  if (count === undefined || count === null) {
    return (
      <Badge variant="secondary" className="tabular-nums">
        {isFetching ? <Loader2 className="size-3 animate-spin" aria-hidden /> : "—"}
      </Badge>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="secondary" className="gap-1 tabular-nums" aria-label={`${isExact ? "" : "about "}${count} contacts`}>
          {isFetching ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
          {formatCount(count, !isExact)}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{isExact ? "Exact count" : "Planner estimate — exact counts on 2M rows are slow, so this is approximate"}</TooltipContent>
    </Tooltip>
  );
}
