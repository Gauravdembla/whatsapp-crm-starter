"use client";

import { parseAsStringLiteral, useQueryState } from "nuqs";
import { RotateCcw, UserX } from "lucide-react";
import { toast } from "sonner";
import { errorMessage, isApiError } from "@/lib/api/problem";
import { useHasRole } from "@/components/auth/require-role";
import { EmptyState } from "@/components/empty-state";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BackLink } from "@/components/back-link";
import { useContact, useRestoreContact } from "../../hooks";
import { ActivityTab } from "./activity-tab";
import { CampaignUsageTab } from "./campaign-usage-tab";
import { ContactHeader } from "./contact-header";
import { CoursesTab } from "./courses-tab";
import { MessagesTab } from "./messages-tab";
import { NotesTab } from "./notes-tab";
import { OverviewTab } from "./overview-tab";
import { PaymentsTab } from "./payments-tab";
import { PersonalInfoTab } from "./personal-info-tab";

const TABS = ["overview", "activity", "notes", "messages", "payments", "courses", "personal", "usage"] as const;
const tabParser = parseAsStringLiteral(TABS).withDefault("overview");

export function ContactDetailPage({ id }: { id: string }) {
  const q = useContact(id);
  const [tab, setTab] = useQueryState("tab", tabParser);
  const restore = useRestoreContact();
  const canRestore = useHasRole(["admin", "manager"]);

  if (q.isPending) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-2/3" />
        <Skeleton className="h-8 w-full max-w-lg" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (q.isError) {
    const gone = isApiError(q.error, 404);
    return (
      <div className="space-y-6">
        <BackLink href="/contacts">All contacts</BackLink>
        {gone ? (
          <EmptyState
            icon={UserX}
            title="Contact not found"
            description="It may have been deleted. Deleted contacts can be restored by an admin or manager."
            action={
              canRestore ? (
                <Button variant="outline" onClick={() => restore.mutateAsync(id).then(() => toast.success("Contact restored")).catch((e: unknown) => toast.error(errorMessage(e)))} disabled={restore.isPending}>
                  <RotateCcw className="size-4" /> Try restoring
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ProblemError error={q.error} />
        )}
      </div>
    );
  }
  const contact = q.data;

  return (
    <div className="space-y-6">
      <BackLink href="/contacts">All contacts</BackLink>
      <ContactHeader contact={contact} />
      <Tabs value={tab} onValueChange={(v) => void setTab(v as (typeof TABS)[number])}>
        <TabsList variant="line" className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
          <TabsTrigger value="messages">Messages</TabsTrigger>
          <TabsTrigger value="payments">Payments</TabsTrigger>
          <TabsTrigger value="courses">Courses</TabsTrigger>
          <TabsTrigger value="personal">Personal information</TabsTrigger>
          <TabsTrigger value="usage">Campaign usage</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="pt-4">
          <OverviewTab contact={contact} />
        </TabsContent>
        <TabsContent value="activity" className="pt-4">
          <ActivityTab contactId={contact.id} />
        </TabsContent>
        <TabsContent value="notes" className="pt-4">
          <NotesTab contactId={contact.id} />
        </TabsContent>
        <TabsContent value="messages" className="pt-4">
          <MessagesTab contact={contact} />
        </TabsContent>
        <TabsContent value="payments" className="pt-4">
          <PaymentsTab contactId={contact.id} />
        </TabsContent>
        <TabsContent value="courses" className="pt-4">
          <CoursesTab contactId={contact.id} />
        </TabsContent>
        <TabsContent value="personal" className="pt-4">
          <PersonalInfoTab contactId={contact.id} />
        </TabsContent>
        <TabsContent value="usage" className="pt-4">
          <CampaignUsageTab contactId={contact.id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
