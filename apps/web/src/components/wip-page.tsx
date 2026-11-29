import { Construction } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";

interface WipPageProps {
  title: string;
  description?: string;
  /** What the finished page will show, for the next agent and for curious users. */
  planned?: string;
}

/** Consistent placeholder for routes whose API module is still being built. */
export function WipPage({ title, description, planned }: WipPageProps) {
  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description} />
      <EmptyState
        icon={Construction}
        title="In progress"
        description={planned ?? "This page is being built. The route, navigation and layout are in place; the content lands with its API module."}
      />
    </div>
  );
}
