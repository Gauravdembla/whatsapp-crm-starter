"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { connectionsApi } from "./api";
import type { ConnectionsQuery, PatchConnectionBody, TemplatesQuery } from "./types";

export function useConnections(query: ConnectionsQuery = {}) {
  return useQuery({ queryKey: queryKeys.connections.list(query), queryFn: () => connectionsApi.list(query) });
}

/** Per-sender campaign usage, used to spread load across numbers instead of repeating one. */
export function useConnectionUsage(since?: string) {
  return useQuery({ queryKey: queryKeys.connections.usage(since), queryFn: () => connectionsApi.usage(since) });
}

export function useConnection(id: string | null) {
  return useQuery({
    queryKey: queryKeys.connections.detail(id ?? ""),
    queryFn: () => connectionsApi.get(id as string),
    enabled: id !== null,
  });
}

export function useConnectionTemplates(connectionId: string | null, query: TemplatesQuery = {}) {
  return useQuery({
    queryKey: queryKeys.connections.templates(connectionId ?? "", query),
    queryFn: () => connectionsApi.templates(connectionId as string, query),
    enabled: connectionId !== null,
  });
}

export function useTemplate(id: string | null) {
  return useQuery({
    queryKey: queryKeys.templates.detail(id ?? ""),
    queryFn: () => connectionsApi.template(id as string),
    enabled: id !== null,
  });
}

function useInvalidateConnections() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: queryKeys.connections.all });
}

export function useCreateConnection() {
  const invalidate = useInvalidateConnections();
  return useMutation({ mutationFn: connectionsApi.create, onSuccess: invalidate });
}

export function usePatchConnection() {
  const invalidate = useInvalidateConnections();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: PatchConnectionBody }) => connectionsApi.patch(id, body),
    onSuccess: invalidate,
  });
}

export function useDeleteConnection() {
  const invalidate = useInvalidateConnections();
  return useMutation({ mutationFn: connectionsApi.remove, onSuccess: invalidate });
}

export function useTestConnection() {
  const invalidate = useInvalidateConnections();
  return useMutation({ mutationFn: connectionsApi.test, onSuccess: invalidate });
}

export function useSyncTemplates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: connectionsApi.syncTemplates,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.connections.all });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs.all });
    },
  });
}
