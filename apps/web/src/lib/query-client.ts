import { QueryClient } from "@tanstack/react-query";
import { isApiError } from "./api/problem";

/** Never retry client errors (auth/validation/not-found); retry network/5xx twice. */
export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: (count, err) => !(isApiError(err) && err.status < 500) && count < 2,
      },
      mutations: { retry: false },
    },
  });
}
