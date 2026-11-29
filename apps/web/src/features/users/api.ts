import { api, unwrap } from "@/lib/api/client";
import type { CreateUserBody, CreateUserResponse, PatchUserBody, UserDto } from "@/lib/api/dto";

export const usersApi = {
  list: (): Promise<UserDto[]> => unwrap(api.GET("/v1/users")),
  create: (body: CreateUserBody): Promise<CreateUserResponse> => unwrap(api.POST("/v1/users", { body })),
  patch: (id: string, body: PatchUserBody): Promise<UserDto> => unwrap(api.PATCH("/v1/users/{id}", { params: { path: { id } }, body })),
  deactivate: (id: string) => unwrap(api.DELETE("/v1/users/{id}", { params: { path: { id }, query: { mode: "deactivate" } } })),
  remove: (id: string) => unwrap(api.DELETE("/v1/users/{id}", { params: { path: { id }, query: { mode: "delete" } } })),
  resetPassword: (id: string) => unwrap(api.POST("/v1/users/{id}/reset-password", { params: { path: { id } } })),
};
