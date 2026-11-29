"use client";

import { useEffect } from "react";

/**
 * A deploy replaces the hashed chunks this page was built against, so a tab left open since before
 * it can no longer load the code a button needs. The click then does nothing at all — no request,
 * no message — which reads as "it just doesn't save". One reload picks up the new build.
 *
 * Reloading is attempted once per tab; a second failure is left alone so a genuinely broken build
 * cannot put the page in a refresh loop.
 */
const KEY = "aoe_chunk_reload_at";
const RETRY_AFTER_MS = 60_000;

export const isStaleChunk = (message: string) =>
  /ChunkLoadError|Loading chunk [\w-]+ failed|Failed to fetch dynamically imported module|error loading dynamically imported module/i.test(message);

export function ChunkRecovery() {
  useEffect(() => {
    const recover = (message: string) => {
      if (!isStaleChunk(message)) return;
      let last = 0;
      try {
        last = Number(sessionStorage.getItem(KEY) ?? 0);
      } catch {
        /* private mode */
      }
      if (Date.now() - last < RETRY_AFTER_MS) return;
      try {
        sessionStorage.setItem(KEY, String(Date.now()));
      } catch {
        /* private mode */
      }
      window.location.reload();
    };

    const onError = (e: ErrorEvent) => recover(e.message || String(e.error ?? ""));
    const onRejection = (e: PromiseRejectionEvent) => {
      const reason = e.reason as { message?: string; name?: string } | string | undefined;
      recover(typeof reason === "string" ? reason : `${reason?.name ?? ""} ${reason?.message ?? ""}`);
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
