import type { Metadata } from "next";
import { RequireRole } from "@/components/auth/require-role";
import { ShowcaseFigures } from "@/features/payments/components/showcase-figures";
import { ShowcaseWebinars } from "@/features/webinars/components/showcase-webinars";

export const metadata: Metadata = { title: "Showcase figures" };

export default function Page() {
  return (
    <RequireRole roles={["admin"]}>
      <div className="space-y-6">
        <ShowcaseFigures />
        <ShowcaseWebinars />
      </div>
    </RequireRole>
  );
}
