import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface BackLinkProps {
  href: string;
  /** Where it goes, e.g. "All campaigns". */
  children: React.ReactNode;
  className?: string;
}

/**
 * The "up to the list" affordance on record detail screens. It sits above the
 * `PageHeader`, flush with the page's left edge — never inside `PageHeader actions`,
 * where it would compete with that page's real (and sometimes destructive) buttons.
 */
export function BackLink({ href, children, className }: BackLinkProps) {
  return (
    <Button variant="ghost" size="sm" asChild className={cn("-ml-2 self-start", className)}>
      <Link href={href}>
        <ArrowLeft className="size-4" aria-hidden /> {children}
      </Link>
    </Button>
  );
}
