"use client";

import { useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { queryKeys } from "@/lib/query-keys";
import { tokenStore } from "@/lib/auth/token-store";
import { authApi } from "./api";
import type { UserDto, UserRole } from "@/lib/api/dto";

const getServerToken = () => null;

/** Reactive view of the in-memory access token (null when signed out). */
export function useAccessToken() {
  return useSyncExternalStore(tokenStore.subscribe, tokenStore.get, getServerToken);
}

export function useMe() {
  const token = useAccessToken();
  return useQuery({
    queryKey: queryKeys.auth.me(),
    queryFn: authApi.me,
    staleTime: 5 * 60_000,
    enabled: token !== null,
  });
}

export function useRole(): UserRole | undefined {
  return useMe().data?.role;
}

export function displayName(u: Pick<UserDto, "firstName" | "lastName" | "email"> | undefined) {
  if (!u) return "";
  const name = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
  return name || u.email;
}

export function initials(u: Pick<UserDto, "firstName" | "lastName" | "email"> | undefined) {
  if (!u) return "?";
  const parts = [u.firstName, u.lastName].filter((p): p is string => Boolean(p));
  if (parts.length) return parts.map((p) => p[0]?.toUpperCase() ?? "").join("").slice(0, 2);
  return u.email.slice(0, 2).toUpperCase();
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.login,
    onSuccess: (r) => qc.setQueryData(queryKeys.auth.me(), r.user),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: authApi.logout,
    onSettled: () => {
      qc.clear();
      router.replace("/login");
    },
  });
}

export function useChangePassword() {
  return useMutation({ mutationFn: authApi.changePassword });
}

export function useSessions() {
  return useQuery({ queryKey: queryKeys.auth.sessions(), queryFn: authApi.sessions });
}

export function useRevokeSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.revokeSession,
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.auth.sessions() }),
  });
}
