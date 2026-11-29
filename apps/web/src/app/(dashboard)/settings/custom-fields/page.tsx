import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { CustomFieldsPage } from "@/features/custom-fields/components/custom-fields-page";

export const metadata: Metadata = { title: "Custom fields" };

export default function Page() {
  return (
    <RequireRole roles={["admin", "manager"]}>
      <CustomFieldsPage />
    </RequireRole>
  );
}
