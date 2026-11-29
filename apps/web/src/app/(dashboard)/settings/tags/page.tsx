import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { TagsPage } from "@/features/tags/components/tags-page";

export const metadata: Metadata = { title: "Tags" };

export default function Page() {
  return (
    <RequireRole roles={["admin", "manager"]}>
      <TagsPage />
    </RequireRole>
  );
}
