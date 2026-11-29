import { pgTable, uuid, text, boolean, char, index, uniqueIndex, integer } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { bytea, ts, createdAt, updatedAt } from './_common.js';
import { userRole } from './enums.js';

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  legacyId: char('legacy_id', { length: 24 }).unique(),
  email: text('email').notNull(),
  firstName: text('first_name'),
  lastName: text('last_name'),
  phoneE164: text('phone_e164'),
  passwordHash: text('password_hash').notNull(),
  role: userRole('role').notNull().default('agent'),
  isActive: boolean('is_active').notNull().default(true),
  passwordChangedAt: ts('password_changed_at'),
  lastLoginAt: ts('last_login_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('users_email_uq').on(sql`lower(${t.email})`)]);

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  refreshTokenHash: bytea('refresh_token_hash').notNull().unique(),
  familyId: uuid('family_id').notNull(),
  userAgent: text('user_agent'),
  ip: text('ip'),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  replacedBy: uuid('replaced_by'),
  createdAt: createdAt(),
  lastUsedAt: ts('last_used_at'),
}, (t) => [index('sessions_user_ix').on(t.userId).where(sql`${t.revokedAt} is null`)]);

export const passwordResetTokens = pgTable('password_reset_tokens', {
  tokenHash: bytea('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
});

export const apiKeys = pgTable('api_keys', {
  id: uuid('id').primaryKey(),
  legacyId: char('legacy_id', { length: 24 }).unique(),
  name: text('name').notNull(),
  prefix: text('prefix').notNull(),
  keyHash: bytea('key_hash').notNull().unique(),
  scopes: text('scopes').array().notNull(),
  isActive: boolean('is_active').notNull().default(true),
  rateLimitPerMin: integer('rate_limit_per_min').notNull().default(600),
  lastUsedAt: ts('last_used_at'),
  expiresAt: ts('expires_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  revokedAt: ts('revoked_at'),
});
