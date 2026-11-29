"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { ApiError, explainError } from "@/lib/api/problem";
import { explainTransportError, oneLine } from "@/lib/api/explain";

/**
 * Last line of defence for the "every error is visible" rule: a request that failed where no code
 * caught it (a `mutateAsync` without a `catch`) would otherwise only reach the browser console.
 */
export function UnhandledErrors() {
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      if (!(e.reason instanceof ApiError) && !explainTransportError(e.reason)) return;
      const x = explainError(e.reason);
      toast.error(x.title, { description: oneLine(x), duration: 10_000 });
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, []);
  return null;
}
