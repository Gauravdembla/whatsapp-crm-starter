import { api, unwrap } from "@/lib/api/client";
import { ApiError, toProblem } from "@/lib/api/problem";
import { tokenStore } from "@/lib/auth/token-store";
import { refreshSession } from "@/lib/auth/refresh";
import type { Ok } from "@/lib/api/schema";
import type {
  CampaignDto, CampaignsPage, CampaignsQuery, CreateCampaignBody, ErrorSummary, PatchCampaignBody, PreviewDto, RecipientsPage, RecipientsQuery,
  ResendFailedBody, SampleContext, TestSendResult,
} from "./types";

const P = (id: string) => ({ params: { path: { id } } });
const action = (path: "submit" | "cancel" | "pause" | "resume" | "trigger-now") => (id: string): Promise<CampaignDto> =>
  unwrap(api.POST(`/v1/campaigns/{id}/${path}`, P(id)));

export type CustomFieldDto = Ok<"/v1/custom-fields", "get">[number];

/** Either a streamed CSV blob or a queued export id when the recipient count is above the streaming limit. */
export type CsvExportResult = { kind: "file"; blob: Blob; filename: string } | { kind: "queued"; exportId: string };

export const campaignsApi = {
  list: (query: CampaignsQuery): Promise<CampaignsPage> => unwrap(api.GET("/v1/campaigns", { params: { query } })),
  get: (id: string): Promise<CampaignDto> => unwrap(api.GET("/v1/campaigns/{id}", P(id))),
  create: (body: CreateCampaignBody): Promise<CampaignDto> => unwrap(api.POST("/v1/campaigns", { body })),
  patch: (id: string, body: PatchCampaignBody): Promise<CampaignDto> => unwrap(api.PATCH("/v1/campaigns/{id}", { ...P(id), body })),
  remove: (id: string) => unwrap(api.DELETE("/v1/campaigns/{id}", P(id))),
  submit: action("submit"),
  cancel: action("cancel"),
  pause: action("pause"),
  resume: action("resume"),
  triggerNow: action("trigger-now"),
  duplicate: (id: string): Promise<CampaignDto> => unwrap(api.POST("/v1/campaigns/{id}/duplicate", P(id))),
  resendFailed: (id: string, body: ResendFailedBody): Promise<CampaignDto> => unwrap(api.POST("/v1/campaigns/{id}/resend-failed", { ...P(id), body })),
  preview: (id: string, sample?: SampleContext): Promise<PreviewDto> => unwrap(api.POST("/v1/campaigns/{id}/preview", { ...P(id), body: { sample } })),
  testSend: (id: string, phone: string, sample?: SampleContext): Promise<TestSendResult> => unwrap(api.POST("/v1/campaigns/{id}/test-send", { ...P(id), body: { phone, sample } })),
  recipients: (id: string, query: RecipientsQuery): Promise<RecipientsPage> => unwrap(api.GET("/v1/campaigns/{id}/recipients", { params: { path: { id }, query } })),
  errors: (id: string): Promise<ErrorSummary> => unwrap(api.GET("/v1/campaigns/{id}/errors", P(id))),
  customFields: (): Promise<CustomFieldDto[]> => unwrap(api.GET("/v1/custom-fields")),

  /** Streams `export.csv` (bearer header, not a plain link) so the 202 "queued" branch can be surfaced. */
  async exportCsv(id: string, status?: string): Promise<CsvExportResult> {
    if (tokenStore.isExpiringSoon()) await refreshSession();
    const qs = status ? `?status=${encodeURIComponent(status)}` : "";
    const res = await fetch(`/v1/campaigns/${id}/export.csv${qs}`, { headers: { authorization: `Bearer ${tokenStore.get() ?? ""}` }, credentials: "include" });
    if (res.status === 202) return { kind: "queued", exportId: ((await res.json()) as { exportId: string }).exportId };
    if (!res.ok) {
      let body: unknown;
      try { body = await res.json(); } catch { body = undefined; }
      throw new ApiError(toProblem(res.status, body, res.statusText));
    }
    const disposition = res.headers.get("content-disposition") ?? "";
    const filename = /filename="?([^"]+)"?/.exec(disposition)?.[1] ?? `campaign-${id}${status ? `-${status}` : ""}.csv`;
    return { kind: "file", blob: await res.blob(), filename };
  },
};

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
