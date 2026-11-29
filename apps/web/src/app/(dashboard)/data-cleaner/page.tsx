import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { PastePage } from "@/features/data-cleaner/components/paste-page";

export const metadata: Metadata = { title: "Data Cleaner" };

export default function Page() {
  return (
    <RequireRole roles={["admin", "manager"]}>
      <PastePage />
    </RequireRole>
  );
}
