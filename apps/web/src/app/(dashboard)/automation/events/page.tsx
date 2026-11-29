import type { Metadata } from "next";
import { Suspense } from "react";
import { RequireRole } from "@/components/auth/require-role";
import { EventsPage } from "@/features/events/components/events-page";

export const metadata: Metadata = { title: "Event log" };

export default function Page() {
  return (
    <RequireRole roles={["admin"]}>
      <Suspense>
        <EventsPage />
      </Suspense>
    </RequireRole>
  );
}
