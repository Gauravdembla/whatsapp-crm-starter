import { api, unwrap } from "@/lib/api/client";
import type { AuditPage, AuditQuery } from "@/lib/api/dto";

export const auditApi = {
  list: (query: AuditQuery): Promise<AuditPage> => unwrap(api.GET("/v1/audit-log", { params: { query } })),
};
