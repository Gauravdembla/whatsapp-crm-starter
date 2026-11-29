import createClient from "openapi-fetch";
import type { paths } from "./types";
import { ApiError, toProblem } from "./problem";
import { tokenStore } from "@/lib/auth/token-store";
import { refreshSession } from "@/lib/auth/refresh";

const AUTH_PUBLIC = ["/v1/auth/login", "/v1/auth/refresh", "/v1/auth/logout", "/v1/auth/forgot-password", "/v1/auth/reset-password"];

const withToken = (req: Request, token: string | null) => {
  const headers = new Headers(req.headers);
  if (token) headers.set("authorization", `Bearer ${token}`);
  else headers.delete("authorization");
  return new Request(req, { headers });
};

/**
 * Attaches the in-memory bearer token, and on a 401 refreshes once via the
 * httpOnly cookie and replays the request. Requests are same-origin (`/v1/*`
 * is rewritten to the API in `next.config.ts`).
 */
async function authFetch(input: Request): Promise<Response> {
  const isPublic = AUTH_PUBLIC.some((p) => new URL(input.url).pathname === p);
  if (isPublic) return fetch(input);

  if (tokenStore.isExpiringSoon()) await refreshSession();
  const replay = input.clone();
  const res = await fetch(withToken(input, tokenStore.get()));
  if (res.status !== 401) return res;

  const user = await refreshSession();
  if (!user) return res;
  return fetch(withToken(replay, tokenStore.get()));
}

export const api = createClient<paths>({ baseUrl: "", credentials: "include", fetch: authFetch });

interface FetchResult<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/**
 * Escape hatch for endpoints not yet present in the generated OpenAPI types
 * (other modules are still being built). Same auth/refresh behaviour as `api`.
 */
export async function rawGet<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authFetch(new Request(path, { ...init, headers: { accept: "application/json", ...init?.headers } }));
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) throw new ApiError(toProblem(res.status, body, res.statusText));
  return body as T;
}

/**
 * Authenticated request returning the raw `Response` — for multipart uploads and
 * file downloads (CSV) that have no JSON body/response in the OpenAPI types.
 * Throws `ApiError` on non-2xx.
 */
export async function rawFetch(path: string, init?: RequestInit): Promise<Response> {
  const res = await authFetch(new Request(path, init));
  if (res.ok) return res;
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    /* non-JSON body */
  }
  throw new ApiError(toProblem(res.status, body, res.statusText));
}

/** Turns an openapi-fetch result into `data`, throwing `ApiError` (RFC 7807) on failure. */
export async function unwrap<T>(p: Promise<FetchResult<T>>): Promise<T> {
  const { data, error, response } = await p;
  if (error !== undefined || !response.ok) throw new ApiError(toProblem(response.status, error, response.statusText));
  return data as T;
}
