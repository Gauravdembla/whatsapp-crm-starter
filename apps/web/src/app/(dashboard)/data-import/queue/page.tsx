import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { QueuePage } from "@/features/data-import/components/queue-page";

export const metadata: Metadata = { title: "Import queue" };

export default function Page() {
  return (
    <RequireRole roles={["admin", "manager"]}>
      <QueuePage />
    </RequireRole>
  );
}
