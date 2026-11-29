"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/lib/api/client";
import type { Body, Ok } from "@/lib/api/schema";

export type Plan = Ok<"/v1/planner/plans/{id}", "get">;
export type PlanListItem = Ok<"/v1/planner/plans", "get">["data"][number];
export type DataRow = Plan["dataRows"][number];
export type WabaRow = Plan["wabaRows"][number];
export type PlanSettings = Body<"/v1/planner/plans", "post">;
export type PlanEdit = Body<"/v1/planner/plans/{id}", "patch">;
export type Rule = Ok<"/v1/planner/rules", "get">["data"][number];
export type RuleBody = Body<"/v1/planner/rules", "post">;

const KEY = ["planner"] as const;

export const usePlans = () => useQuery({
  queryKey: [...KEY, "plans"],
  queryFn: () => unwrap(api.GET("/v1/planner/plans")),
  refetchInterval: (q) => (q.state.data?.data.some((p) => p.status === "building") ? 2000 : false),
});

/** Polls while the suggestion is being built in the background. */
export const usePlan = (id: string | null) => useQuery({
  queryKey: [...KEY, "plan", id],
  queryFn: () => unwrap(api.GET("/v1/planner/plans/{id}", { params: { path: { id: id! } } })),
  enabled: !!id,
  refetchInterval: (q) => (q.state.data?.status === "building" || q.state.data?.facts.wabaBuilding ? 2000 : false),
});

export function useCreatePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PlanSettings) => unwrap(api.POST("/v1/planner/plans", { body })),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, "plans"] }),
  });
}

export function useEditPlan(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PlanEdit) => unwrap(api.PATCH("/v1/planner/plans/{id}", { params: { path: { id } }, body })),
    onSuccess: (plan) => qc.setQueryData([...KEY, "plan", id], plan),
  });
}

export function useUsePlan(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/v1/planner/plans/{id}/use", { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDiscardPlan(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/v1/planner/plans/{id}/discard", { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeletePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE("/v1/planner/plans/{id}", { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, "plans"] }),
  });
}

export function useResuggestWaba(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/v1/planner/plans/{id}/waba-resuggest", { params: { path: { id } } })),
    onSuccess: (plan) => qc.setQueryData([...KEY, "plan", id], plan),
  });
}

export function useWriteWabaSheet(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/v1/planner/plans/{id}/waba-sheet", { params: { path: { id } } })),
    onSuccess: (plan) => qc.setQueryData([...KEY, "plan", id], plan),
  });
}

export type AutoPlan = Ok<"/v1/planner/auto", "get">;
/** The GET shape: every field present (the PUT body makes them optional, defaults fill them in). */
export type AutoPlanSettings = AutoPlan["settings"];
export const useAutoPlan = () => useQuery({ queryKey: [...KEY, "auto"], queryFn: () => unwrap(api.GET("/v1/planner/auto")) });
export function useSaveAutoPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AutoPlanSettings) => unwrap(api.PUT("/v1/planner/auto", { body })),
    onSuccess: (s) => qc.setQueryData([...KEY, "auto"], s),
  });
}
/** Builds today's plan now, as the 04:30 job would. */
export function useRunAutoPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST("/v1/planner/auto/run")),
    onSuccess: (s) => { qc.setQueryData([...KEY, "auto"], s); void qc.invalidateQueries({ queryKey: [...KEY, "plans"] }); },
  });
}

export const useRules = () => useQuery({ queryKey: [...KEY, "rules"], queryFn: () => unwrap(api.GET("/v1/planner/rules")) });

export function useSaveRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RuleBody) => unwrap(api.POST("/v1/planner/rules", { body })),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, "rules"] }),
  });
}

export function useDeleteRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE("/v1/planner/rules/{id}", { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, "rules"] }),
  });
}

export const wabaCsvPath = (id: string) => `/v1/planner/plans/${id}/waba.csv`;
