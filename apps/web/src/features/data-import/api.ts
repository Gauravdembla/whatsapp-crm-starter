import { api, unwrap } from "@/lib/api/client";
import type { AddSheetSourceBody, QueueSheetsBody, QueueSheetsResult, QueueState, SheetImportDto, SheetImportsPage, SheetSourceDto, SheetSourcesPage, SheetTabsResponse } from "@/lib/api/dto";

const P = (id: string) => ({ params: { path: { id } } });

export const dataImportApi = {
  listSources: (q: { q?: string; cursor?: string; limit?: number }): Promise<SheetSourcesPage> => unwrap(api.GET("/v1/data-import/sources", { params: { query: q } })),
  addSource: (body: AddSheetSourceBody): Promise<SheetSourceDto> => unwrap(api.POST("/v1/data-import/sources", { body })),
  getSource: (id: string): Promise<SheetSourceDto> => unwrap(api.GET("/v1/data-import/sources/{id}", P(id))),
  patchSource: (id: string, body: { label?: string; notes?: string | null; clearSavedMapping?: boolean }): Promise<SheetSourceDto> =>
    unwrap(api.PATCH("/v1/data-import/sources/{id}", { ...P(id), body })),
  removeSource: (id: string) => unwrap(api.DELETE("/v1/data-import/sources/{id}", P(id))),
  /** The flags travel as words: the API reads "false" as false, which a bare boolean coercion would not. */
  tabs: (id: string, refresh = false): Promise<SheetTabsResponse> => unwrap(api.GET("/v1/data-import/sources/{id}/tabs", { params: { path: { id }, query: { refresh: String(refresh) } } })),
  history: (id: string, q: { tab?: string; cursor?: string; limit?: number }): Promise<SheetImportsPage> =>
    unwrap(api.GET("/v1/data-import/sources/{id}/history", { params: { path: { id }, query: q } })),
  queue: (body: QueueSheetsBody): Promise<QueueSheetsResult> => unwrap(api.POST("/v1/data-import/queue", { body })),
  listQueue: ({ active, ...q }: { active?: boolean; sourceId?: string; cursor?: string; limit?: number }): Promise<SheetImportsPage> =>
    unwrap(api.GET("/v1/data-import/queue", { params: { query: { ...q, ...(active === undefined ? {} : { active: String(active) }) } } })),
  queueState: (): Promise<QueueState> => unwrap(api.GET("/v1/data-import/queue/state")),
  pause: (paused: boolean): Promise<QueueState> => unwrap(api.POST("/v1/data-import/queue/pause", { body: { paused } })),
  getImport: (id: string): Promise<SheetImportDto> => unwrap(api.GET("/v1/data-import/imports/{id}", P(id))),
  dequeue: (id: string) => unwrap(api.DELETE("/v1/data-import/queue/{id}", P(id))),
  cancel: (id: string) => unwrap(api.POST("/v1/data-import/imports/{id}/cancel", P(id))),
};
