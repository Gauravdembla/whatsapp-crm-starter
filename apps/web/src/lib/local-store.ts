"use client";

import { useSyncExternalStore } from "react";

/**
 * Tiny localStorage-backed store with a React subscription. Values are JSON;
 * reads/writes are guarded so private windows or blocked storage degrade to memory.
 */
export function createLocalStore<T>(key: string, initial: T, validate: (v: unknown) => v is T) {
  let cached: T | undefined;
  const listeners = new Set<() => void>();

  const read = (): T => {
    if (cached !== undefined) return cached;
    try {
      const raw = typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
      const parsed: unknown = raw ? JSON.parse(raw) : undefined;
      cached = validate(parsed) ? parsed : initial;
    } catch {
      cached = initial;
    }
    return cached;
  };

  const write = (next: T) => {
    cached = next;
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
    listeners.forEach((l) => l());
  };

  const subscribe = (l: () => void) => {
    listeners.add(l);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) {
        cached = undefined;
        l();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(l);
      window.removeEventListener("storage", onStorage);
    };
  };

  return {
    get: read,
    set: write,
    update: (fn: (prev: T) => T) => write(fn(read())),
    subscribe,
    /** Hook: current value (server snapshot is `initial`). */
    use: () => useSyncExternalStore(subscribe, read, () => initial),
  };
}
