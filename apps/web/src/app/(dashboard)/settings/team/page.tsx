import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { TeamPage } from "@/features/users/components/team-page";

export const metadata: Metadata = { title: "Team" };

export default function Page() {
  return (
    <RequireRole roles={["admin", "manager"]}>
      <TeamPage />
    </RequireRole>
  );
}
