import { api, unwrap } from "@/lib/api/client";
import type { ChangePasswordBody, LoginBody, LoginResponse, SessionDto, UserDto } from "@/lib/api/dto";
import { setSessionMarker, tokenStore } from "@/lib/auth/token-store";
import { signOutLocally } from "@/lib/auth/refresh";

export const authApi = {
  async login(body: LoginBody): Promise<LoginResponse> {
    const r = await unwrap(api.POST("/v1/auth/login", { body }));
    tokenStore.set(r.accessToken, r.expiresIn);
    setSessionMarker(true);
    return r;
  },
  async logout(): Promise<void> {
    await api.POST("/v1/auth/logout").catch(() => undefined);
    signOutLocally();
  },
  forgotPassword: (email: string) => unwrap(api.POST("/v1/auth/forgot-password", { body: { email } })),
  resetPassword: (body: { token: string; password: string }) => unwrap(api.POST("/v1/auth/reset-password", { body })),
  me: (): Promise<UserDto> => unwrap(api.GET("/v1/auth/me")),
  changePassword: (body: ChangePasswordBody) => unwrap(api.PUT("/v1/auth/me/password", { body })),
  sessions: (): Promise<SessionDto[]> => unwrap(api.GET("/v1/auth/sessions")),
  revokeSession: (id: string) => unwrap(api.DELETE("/v1/auth/sessions/{id}", { params: { path: { id } } })),
  logoutAll: () => unwrap(api.POST("/v1/auth/logout-all")),
};
