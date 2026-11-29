import { api, unwrap } from "@/lib/api/client";
import type { JobDto, JobsPage, JobsQuery } from "@/lib/api/dto";

export const jobsApi = {
  list: (query: JobsQuery): Promise<JobsPage> => unwrap(api.GET("/v1/jobs", { params: { query } })),
  get: (id: string): Promise<JobDto> => unwrap(api.GET("/v1/jobs/{id}", { params: { path: { id } } })),
  cancel: (id: string): Promise<JobDto> => unwrap(api.POST("/v1/jobs/{id}/cancel", { params: { path: { id } } })),
};
