"use client";

import { useEffect, useRef, useState } from "react";
import { tokenStore } from "@/lib/auth/token-store";
import { refreshSession } from "@/lib/auth/refresh";

/** `reconnecting`: the stream dropped and a new attempt is scheduled or under way. */
export type StreamState = "idle" | "connecting" | "open" | "ended" | "reconnecting";

const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

interface Options<T> {
  /** Called for every `data:` payload (already JSON-parsed). */
  onMessage: (event: string, data: T) => void;
  enabled?: boolean;
  /** Event name that marks a clean end of stream (default `end`). */
  endEvent?: string;
}

/**
 * Server-sent events over `fetch` (so the bearer header can be set; `EventSource` cannot).
 * Parses `event:` / `data:` lines from the ReadableStream. A stream that fails or closes without
 * the end event (an API restart mid-campaign) is retried with backoff; meanwhile the state is
 * `reconnecting` so the caller can fall back to polling and say so.
 */
export function useEventStream<T = unknown>(url: string | null, { onMessage, enabled = true, endEvent = "end" }: Options<T>) {
  const [state, setState] = useState<StreamState>("idle");
  const [attempt, setAttempt] = useState(0);
  const failures = useRef(0);
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => {
    if (!url || !enabled) {
      setState("idle");
      return;
    }
    const ctrl = new AbortController();
    let cancelled = false;
    let ended = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    setState(failures.current ? "reconnecting" : "connecting");

    const retry = () => {
      if (cancelled) return;
      setState("reconnecting");
      const delay = RETRY_DELAYS_MS[Math.min(failures.current, RETRY_DELAYS_MS.length - 1)];
      failures.current += 1;
      retryTimer = setTimeout(() => setAttempt((a) => a + 1), delay);
    };

    const dispatch = (chunk: string) => {
      let event = "message";
      const dataLines: string[] = [];
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
      }
      if (!dataLines.length) return;
      if (event === endEvent) {
        ended = true;
        setState("ended");
        ctrl.abort();
        return;
      }
      try {
        handler.current(event, JSON.parse(dataLines.join("\n")) as T);
      } catch {
        /* ignore malformed frames */
      }
    };

    (async () => {
      try {
        if (tokenStore.isExpiringSoon()) await refreshSession();
        const res = await fetch(url, {
          headers: { accept: "text/event-stream", authorization: `Bearer ${tokenStore.get() ?? ""}` },
          credentials: "include",
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
        failures.current = 0;
        setState("open");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buffer.indexOf("\n\n")) !== -1) {
            dispatch(buffer.slice(0, idx));
            buffer = buffer.slice(idx + 2);
          }
        }
        if (!cancelled && !ended) retry();
      } catch {
        if (!cancelled && !ended) retry();
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      ctrl.abort();
    };
  }, [url, enabled, endEvent, attempt]);

  return state;
}
