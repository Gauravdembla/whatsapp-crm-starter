"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { PatchCourseBody } from "@/lib/api/dto";
import { coursesApi } from "./api";

export function useCourses(includeInactive = false) {
  return useQuery({ queryKey: queryKeys.courses.list(includeInactive), queryFn: () => coursesApi.list(includeInactive) });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: queryKeys.courses.all });
}

export function useCreateCourse() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: coursesApi.create, onSuccess: invalidate });
}

export function usePatchCourse() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: PatchCourseBody }) => coursesApi.patch(id, body), onSuccess: invalidate });
}

export function useDeleteCourse() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: coursesApi.remove, onSuccess: invalidate });
}
