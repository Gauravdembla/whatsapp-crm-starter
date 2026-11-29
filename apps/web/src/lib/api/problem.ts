import { explainProblem, explainTransportError, oneLine, type Explained } from "./explain";

/** RFC 7807 problem document as emitted by `apps/api/src/plugins/errors.ts`. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  details?: unknown;
  errors?: { path: string; message: string }[];
  requestId?: string;
}

export class ApiError extends Error {
  readonly problem: Problem;
  constructor(problem: Problem) {
    super(problem.detail ?? problem.title);
    this.name = "ApiError";
    this.problem = problem;
  }
  get status() {
    return this.problem.status;
  }
  get code() {
    return this.problem.title;
  }
}

export function isProblem(v: unknown): v is Problem {
  return typeof v === "object" && v !== null && "status" in v && "title" in v;
}

/** A proxy error page is HTML; only a short plain-text body is worth showing to anyone. */
const readableText = (body: unknown) =>
  typeof body === "string" && body.trim() && body.length < 300 && !/^\s*</.test(body) ? body.trim() : undefined;

export function toProblem(status: number, body: unknown, fallback = "Request failed"): Problem {
  if (isProblem(body)) return body;
  return { type: "about:blank", title: status >= 500 ? "internal_error" : "error", status, detail: readableText(body) ?? (fallback || undefined) };
}

export function isApiError(e: unknown, status?: number): e is ApiError {
  return e instanceof ApiError && (status === undefined || e.status === status);
}

/** Title, message, field list and reference for any thrown value, in words for staff. */
export function explainError(e: unknown): Explained {
  if (e instanceof ApiError) return explainProblem(e.problem);
  const transport = explainTransportError(e);
  if (transport) return transport;
  const message = e instanceof Error && e.message ? e.message : "Something went wrong, and the dashboard didn't get a reason.";
  return { title: "Something went wrong", message, fields: [], forTeam: true };
}

export function errorMessage(e: unknown): string {
  return oneLine(explainError(e));
}
