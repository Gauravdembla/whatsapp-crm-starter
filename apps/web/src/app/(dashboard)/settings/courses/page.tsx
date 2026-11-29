import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { CoursesPage } from "@/features/courses/components/courses-page";

export const metadata: Metadata = { title: "Courses" };

export default function Page() {
  return (
    <RequireRole roles={["admin", "manager"]}>
      <CoursesPage />
    </RequireRole>
  );
}
