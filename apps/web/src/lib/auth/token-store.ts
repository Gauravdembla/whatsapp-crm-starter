import { SESSION_MARKER_COOKIE, SESSION_MARKER_MAX_AGE_DAYS } from "./constants";

type Listener = () => void;

let accessToken: string | null = null;
let expiresAt = 0;
const listeners = new Set<Listener>();

const notify = () => listeners.forEach((l) => l());

/** In-memory access token. Never persisted; a page reload re-acquires it via the refresh cookie. */
export const tokenStore = {
  get: () => accessToken,
  isExpiringSoon: (withinMs = 30_000) => !accessToken || Date.now() + withinMs >= expiresAt,
  set(token: string, expiresInSeconds: number) {
    accessToken = token;
    expiresAt = Date.now() + expiresInSeconds * 1000;
    notify();
  },
  clear() {
    accessToken = null;
    expiresAt = 0;
    notify();
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

export function setSessionMarker(present: boolean) {
  if (typeof document === "undefined") return;
  const maxAge = present ? SESSION_MARKER_MAX_AGE_DAYS * 86_400 : 0;
  document.cookie = `${SESSION_MARKER_COOKIE}=${present ? "1" : ""}; Path=/; Max-Age=${maxAge}; SameSite=Lax`;
}

export function hasSessionMarker() {
  if (typeof document === "undefined") return false;
  return document.cookie.split(";").some((c) => c.trim() === `${SESSION_MARKER_COOKIE}=1`);
}
