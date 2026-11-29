"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { useHasRole } from "@/components/auth/require-role";
import { metaAppsApi, type PatchMetaAppBody } from "./api";

/** Meta apps are admin-only on the API; the query is skipped for other roles. */
export function useMetaApps() {
  const isAdmin = useHasRole(["admin"]);
  return useQuery({ queryKey: queryKeys.metaApps.list(), queryFn: metaAppsApi.list, enabled: isAdmin });
}

function useInvalidateMetaApps() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: queryKeys.metaApps.all });
}

export function useCreateMetaApp() {
  const invalidate = useInvalidateMetaApps();
  return useMutation({ mutationFn: metaAppsApi.create, onSuccess: invalidate });
}

export function usePatchMetaApp() {
  const invalidate = useInvalidateMetaApps();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: PatchMetaAppBody }) => metaAppsApi.patch(id, body), onSuccess: invalidate });
}

export function useDeleteMetaApp() {
  const invalidate = useInvalidateMetaApps();
  return useMutation({ mutationFn: metaAppsApi.remove, onSuccess: invalidate });
}
