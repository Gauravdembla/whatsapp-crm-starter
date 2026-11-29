"use client";

import { useEffect, useRef } from "react";
import { useNow } from "./use-now";

/**
 * Minutes since `value` last changed while `active`. A worker killed mid-run (a redeploy) leaves its
 * progress frozen with no error anywhere, so a stopped counter is the only signal the page gets.
 */
export function useMinutesWithoutChange(value: unknown, active: boolean): number {
  const now = useNow(15_000);
  const last = useRef({ value, at: Date.now() });
  useEffect(() => {
    if (!active || last.current.value !== value) last.current = { value, at: Date.now() };
  }, [value, active]);
  return active && last.current.value === value ? Math.floor((now.getTime() - last.current.at) / 60_000) : 0;
}
