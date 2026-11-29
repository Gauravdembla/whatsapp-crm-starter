import { rawGet } from "@/lib/api/client";
import type { ExportDto, Paged } from "@/lib/api/dto";
import { downloadFile } from "@/lib/download";

export const exportsApi = {
  list: (cursor?: string): Promise<Paged<ExportDto>> => {
    const qs = new URLSearchParams({ limit: "50", ...(cursor ? { cursor } : {}) });
    return rawGet<Paged<ExportDto>>(`/v1/exports?${qs.toString()}`);
  },

  /** Failures (an expired file, a missing export) come back as the API's own explanation. */
  download: (id: string, fileName: string | null): Promise<string> => downloadFile(`/v1/exports/${id}/download`, fileName ?? `export-${id.slice(0, 8)}.csv`),
};
