import { api, rawFetch, unwrap } from "@/lib/api/client";
import type { ApplyAccepted, ImportDto, ImportsPage, MappingResult, PasteImportBody, PutMappingBody, StagedGroup, StagedOutcome, StagedRowsPage } from "@/lib/api/dto";

export const importsApi = {
  /** Multipart upload of a CSV in the `file` field; the response carries headers, sample rows and a suggested mapping. */
  async upload(file: File): Promise<ImportDto> {
    const form = new FormData();
    form.append("file", file, file.name);
    const res = await rawFetch("/v1/imports", { method: "POST", body: form, headers: { accept: "application/json" } });
    return (await res.json()) as ImportDto;
  },
  list: (q: { cursor?: string; limit?: number; sourceKind?: "csv" | "sheet" | "paste" }): Promise<ImportsPage> => unwrap(api.GET("/v1/imports", { params: { query: q } })),
  paste: (body: PasteImportBody): Promise<ImportDto> => unwrap(api.POST("/v1/imports/paste", { body })),
  get: (id: string): Promise<ImportDto> => unwrap(api.GET("/v1/imports/{id}", { params: { path: { id } } })),
  setMapping: (id: string, body: PutMappingBody): Promise<MappingResult> => unwrap(api.PUT("/v1/imports/{id}/mapping", { params: { path: { id } }, body })),
  apply: (id: string): Promise<ApplyAccepted> => unwrap(api.POST("/v1/imports/{id}/apply", { params: { path: { id } } })),
  check: (id: string): Promise<ApplyAccepted> => unwrap(api.POST("/v1/imports/{id}/check", { params: { path: { id } } })),
  staged: (id: string, q: { outcome?: StagedOutcome | StagedGroup; cursor?: string; limit?: number }): Promise<StagedRowsPage> => unwrap(api.GET("/v1/imports/{id}/staged", { params: { path: { id }, query: q } })),
  errorsCsvPath: (id: string) => `/v1/imports/${id}/errors.csv`,
  stagedCsvPath: (id: string, outcome?: StagedOutcome | StagedGroup) => `/v1/imports/${id}/staged.csv${outcome ? `?outcome=${outcome}` : ""}`,
};
