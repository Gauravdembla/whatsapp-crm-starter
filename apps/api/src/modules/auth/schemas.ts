import { z } from 'zod';
import { USER_ROLES } from '@aoe/shared';

export const userDto = z.object({
  id: z.string().uuid(), email: z.string(), firstName: z.string().nullable(), lastName: z.string().nullable(),
  phoneE164: z.string().nullable(), role: z.enum(USER_ROLES), isActive: z.boolean(),
  lastLoginAt: z.date().nullable(), createdAt: z.date(),
});
export type UserDto = z.infer<typeof userDto>;

export const loginBody = z.object({ email: z.string().email(), password: z.string().min(1) });
export const loginResponse = z.object({ accessToken: z.string(), expiresIn: z.number(), user: userDto });
export const forgotBody = z.object({ email: z.string().email() });
export const resetBody = z.object({ token: z.string().min(10), password: z.string().min(8).max(200) });
export const changePasswordBody = z.object({ currentPassword: z.string(), newPassword: z.string().min(8).max(200) });
export const sessionDto = z.object({ id: z.string().uuid(), userAgent: z.string().nullable(), ip: z.string().nullable(), createdAt: z.date(), lastUsedAt: z.date().nullable(), current: z.boolean() });
export const okResponse = z.object({ ok: z.literal(true) });
