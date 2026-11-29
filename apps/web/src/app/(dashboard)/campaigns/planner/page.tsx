import type { Metadata } from "next";
import { PlannerPage } from "@/features/planner/components/planner-page";

export const metadata: Metadata = { title: "Plan a run" };

export default function Page() {
  return <PlannerPage />;
}
