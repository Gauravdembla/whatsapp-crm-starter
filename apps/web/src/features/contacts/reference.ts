"use client";

import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/lib/api/client";
import type { CourseDto, CreateCustomFieldBody, CreateTagBody, CustomFieldDto, TagDto } from "@/lib/api/dto";
import { queryKeys } from "@/lib/query-keys";
import { buildFieldCatalogue } from "./filter-dsl";

/** Reference data the contacts pages lean on: custom-field definitions, tags and courses. */
export const referenceApi = {
  customFields: (): Promise<CustomFieldDto[]> => unwrap(api.GET("/v1/custom-fields", { params: { query: { includeArchived: "false" } } })),
  createCustomField: (body: CreateCustomFieldBody): Promise<CustomFieldDto> => unwrap(api.POST("/v1/custom-fields", { body })),
  tags: (): Promise<TagDto[]> => unwrap(api.GET("/v1/tags")),
  createTag: (body: CreateTagBody): Promise<TagDto> => unwrap(api.POST("/v1/tags", { body })),
  courses: (): Promise<CourseDto[]> => unwrap(api.GET("/v1/courses", { params: { query: { includeInactive: "false" } } })),
};

export function useCustomFields() {
  return useQuery({ queryKey: queryKeys.customFields.list(), queryFn: referenceApi.customFields, staleTime: 5 * 60_000 });
}

export function useCreateCustomField() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: referenceApi.createCustomField, onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.customFields.all }) });
}

export function useTags() {
  return useQuery({ queryKey: queryKeys.tags.list(), queryFn: referenceApi.tags, staleTime: 60_000 });
}

export function useCreateTag() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: referenceApi.createTag, onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.tags.all }) });
}

export function useCourses() {
  return useQuery({ queryKey: queryKeys.courses.list(), queryFn: referenceApi.courses, staleTime: 5 * 60_000 });
}

/**
 * System + custom-field + tag fields for the filter builder and column picker.
 * `isError`/`error` are part of the contract: without them a failed catalogue load
 * is indistinguishable from "this workspace has no custom fields", and the filter
 * builder quietly offers a short field list instead of saying anything went wrong.
 */
export function useFieldCatalogue() {
  const q = useCustomFields();
  const catalogue = useMemo(() => buildFieldCatalogue(q.data), [q.data]);
  return { catalogue, customFields: q.data ?? [], isPending: q.isPending, isError: q.isError, error: q.error };
}
