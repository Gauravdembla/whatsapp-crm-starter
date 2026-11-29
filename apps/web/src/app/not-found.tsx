import Link from "next/link";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";

export default function NotFound() {
  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <EmptyState
        icon={Compass}
        title="Page not found"
        description="The link may be old, or the page hasn't been built yet."
        className="w-full max-w-md"
        action={
          <Button asChild variant="outline">
            <Link href="/">Back to overview</Link>
          </Button>
        }
      />
    </div>
  );
}
