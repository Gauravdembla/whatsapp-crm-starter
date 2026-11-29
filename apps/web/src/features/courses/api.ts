import { api, unwrap } from "@/lib/api/client";
import type { CourseDto, CreateCourseBody, PatchCourseBody } from "@/lib/api/dto";

const path = (id: string) => ({ params: { path: { id } } });

export const coursesApi = {
  list: (includeInactive: boolean): Promise<CourseDto[]> =>
    unwrap(api.GET("/v1/courses", { params: { query: { includeInactive: includeInactive ? "true" : "false" } } })),
  create: (body: CreateCourseBody): Promise<CourseDto> => unwrap(api.POST("/v1/courses", { body })),
  patch: (id: string, body: PatchCourseBody): Promise<CourseDto> => unwrap(api.PATCH("/v1/courses/{id}", { ...path(id), body })),
  remove: (id: string) => unwrap(api.DELETE("/v1/courses/{id}", path(id))),
};
