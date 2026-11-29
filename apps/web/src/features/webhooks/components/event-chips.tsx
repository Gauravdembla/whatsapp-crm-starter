import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Compact list of event-type chips, collapsing the overflow into a "+n" chip with a tooltip. */
export function EventChips({ events, max = 3 }: { events: readonly string[]; max?: number }) {
  if (!events.length) return <span className="text-muted-foreground">—</span>;
  const shown = events.slice(0, max);
  const rest = events.slice(max);
  return (
    <div className="flex flex-wrap items-center gap-1">
      {shown.map((e) => (
        <Badge key={e} variant="outline" className="font-mono text-[11px]">
          {e}
        </Badge>
      ))}
      {rest.length ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge variant="secondary" className="text-[11px]">
              +{rest.length}
            </Badge>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs font-mono text-xs">{rest.join(", ")}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}
