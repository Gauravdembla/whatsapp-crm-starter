import type { ImportDto } from "@/lib/api/dto";

/** Badge colour for an import status; an import that was never applied looks like a queued job. */
export const IMPORT_JOB_STATUS: Record<ImportDto["status"], string> = { reading: "running", uploaded: "queued", mapped: "queued", checking: "running", checked: "queued", queued: "queued", running: "running", succeeded: "succeeded", failed: "failed", cancelled: "cancelled" };

/** Plain wording for an import; `stoppedJob` is the job status when the worker died before the import row was updated. */
export function importStatusLabel(status: ImportDto["status"], stoppedJob?: string) {
  if (stoppedJob) return stoppedJob === "cancelled" ? "Cancelled before finishing" : "Stopped before finishing";
  switch (status) {
    case "reading":
      return "Reading the sheet…";
    case "checking":
      return "Checking rows…";
    case "checked":
      return "Checked, waiting for you";
    case "running":
      return "Importing…";
    case "queued":
      return "Waiting to start…";
    case "succeeded":
      return "Finished";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    default:
      return "Not started";
  }
}
