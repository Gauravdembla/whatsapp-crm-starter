import type { Metadata } from "next";
import { TagRulesPage } from "@/features/webinars/components/tag-rules-page";

export const metadata: Metadata = { title: "Webinar tag rules" };

export default function Page() {
  return <TagRulesPage />;
}
