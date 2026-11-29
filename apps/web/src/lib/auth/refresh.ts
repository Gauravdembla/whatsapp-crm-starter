import { hasSessionMarker, setSessionMarker, tokenStore } from "./token-store";

export interface SessionUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  phoneE164: string | null;
  role: "admin" | "manager" | "agent";
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

interface RefreshResponse {
  accessToken: string;
  expiresIn: number;
  user: SessionUser;
}

/** `expired`: the API refused the session; the login page says so instead of appearing out of nowhere. */
export type SignOutReason = "expired" | "signed_out";
type SignedOutListener = (reason: SignOutReason) => void;
const signedOutListeners = new Set<SignedOutListener>();

export interface RefreshResult {
  user: SessionUser | null;
  /** The API could not be reached at all — the session may still be valid. */
  offline: boolean;
  /** Set when something answered but not with a verdict on the session (a 5xx from the API or its proxy). */
  status?: number;
}

let inflight: Promise<RefreshResult> | null = null;

/**
 * A dead API does not always refuse the connection — a proxy in front of it (the
 * Next dev server, nginx) will happily hold the request open instead. Without a
 * deadline the boot promise never settles and the dashboard sits on its skeleton
 * forever, which is the one outcome the offline state exists to prevent.
 */
const REFRESH_TIMEOUT_MS = 10_000;

/**
 * Rotates the httpOnly refresh cookie via `POST /v1/auth/refresh` and stores the
 * new access token in memory. Single-flight: concurrent 401s share one refresh.
 *
 * Distinguishes "the API says this session is gone" (`user: null, offline: false`,
 * which signs out locally) from "the API is unreachable" (`offline: true`). Callers
 * that sign the user out must check `offline` first: a dev-server restart or a Wi-Fi
 * blip is not a reason to throw an operator out of a running campaign.
 */
export function refreshSessionDetailed(): Promise<RefreshResult> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch("/v1/auth/refresh", {
        method: "POST",
        credentials: "include",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
      });
      // Only the API's own verdict on the session signs anyone out. Anything else —
      // a 500/502/503 from the proxy in front of a dead API, a gateway timeout — means
      // the server is unwell, not that this operator is logged out.
      if (res.status === 401 || res.status === 403) {
        signOutLocally(hasSessionMarker() ? "expired" : "signed_out");
        return { user: null, offline: false };
      }
      if (!res.ok) return { user: null, offline: true, status: res.status };
      const body = (await res.json()) as RefreshResponse;
      tokenStore.set(body.accessToken, body.expiresIn);
      setSessionMarker(true);
      return { user: body.user, offline: false };
    } catch {
      return { user: null, offline: true };
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** `refreshSessionDetailed` for callers that only need to know whether a token was obtained. */
export async function refreshSession(): Promise<SessionUser | null> {
  return (await refreshSessionDetailed()).user;
}

export function signOutLocally(reason: SignOutReason = "signed_out") {
  tokenStore.clear();
  setSessionMarker(false);
  signedOutListeners.forEach((l) => l(reason));
}

export function onSignedOut(l: SignedOutListener) {
  signedOutListeners.add(l);
  return () => {
    signedOutListeners.delete(l);
  };
}
