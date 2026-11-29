import { api, unwrap } from "@/lib/api/client";
import type { BulkAccepted, BulkEditSet, ContactLifecycle, ExportAccepted } from "@/lib/api/dto";
import type { FilterNode } from "@/features/contacts/filter-dsl";

/** `ids` for a page selection; `where` for "everything matching the filter". An empty filter (`{and:[]}`) means all contacts. */
export type BulkTarget = { ids: string[] } | { where: FilterNode };

/** Every bulk endpoint answers `202 { jobId }`; progress is polled on `/v1/jobs/:id`. */
export const bulkApi = {
  tag: (target: BulkTarget, tags: string[], mode: "add" | "remove"): Promise<BulkAccepted> =>
    unwrap(api.POST("/v1/contacts/bulk/tag", { body: { target, tags, mode } })),
  edit: (target: BulkTarget, set: BulkEditSet): Promise<BulkAccepted> => unwrap(api.POST("/v1/contacts/bulk/edit", { body: { target, set } })),
  lifecycle: (target: BulkTarget, lifecycle: ContactLifecycle): Promise<BulkAccepted> =>
    unwrap(api.POST("/v1/contacts/bulk/lifecycle", { body: { target, lifecycle } })),
  suppress: (target: BulkTarget, reason?: string): Promise<BulkAccepted> =>
    unwrap(api.POST("/v1/contacts/bulk/suppress", { body: { target, reason: reason || null } })),
  remove: (target: BulkTarget): Promise<BulkAccepted> => unwrap(api.POST("/v1/contacts/bulk/delete", { body: { target } })),
  exportCsv: (target: BulkTarget, fields: string[]): Promise<ExportAccepted> =>
    unwrap(api.POST("/v1/exports", { body: { format: "csv", target, fields } })),
};
