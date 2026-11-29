import 'dotenv/config';
import { resolve } from 'node:path';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  PORT: z.coerce.number().default(3001),
  DATABASE_URL: z.string().url(),
  PGBOSS_SCHEMA: z.string().default('pgboss'),
  JWT_SECRET: z.string().min(32),
  TOKEN_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'must be 32 bytes hex'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().default(15 * 60),
  SESSION_TTL_DAYS: z.coerce.number().default(7),
  PUBLIC_WEB_URL: z.string().default('http://localhost:3000'),
  PUBLIC_API_URL: z.string().default('http://localhost:3001'),
  // Resolved to an absolute path so the API and worker agree on file locations regardless of cwd.
  DATA_DIR: z.string().default('./data').transform((p) => resolve(p)),
  EXPORT_TTL_HOURS: z.coerce.number().default(24),
  ACTIVITY_BULK_THRESHOLD: z.coerce.number().int().default(100_000),
  META_GRAPH_VERSION: z.string().default('v21.0'),
  SEND_DEFAULT_RATE_PER_SEC: z.coerce.number().default(9),
  SEND_DEFAULT_CONCURRENCY: z.coerce.number().default(6),
  LEGACY_WEBHOOK_FORWARD_URL: z.string().optional().transform(v => v || undefined),
  ANTHROPIC_API_KEY: z.string().optional().transform(v => v || undefined),
  /** Reads typed WhatsApp replies to spot an unsubscribe that doesn't say "stop". */
  OPT_OUT_AI_MODEL: z.string().default('claude-haiku-4-5'),
  SMTP_HOST: z.string().optional().transform(v => v || undefined),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional().transform(v => v || undefined),
  SMTP_PASS: z.string().optional().transform(v => v || undefined),
  MAIL_FROM: z.string().optional().transform(v => v || undefined),
  WORKER_QUEUES: z.string().default('all'),
  /** Per-message webhook events are spooled and delivered in batches of this size (see src/lib/message-events.ts). */
  MESSAGE_EVENT_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
  MESSAGE_EVENT_FLUSH_SECONDS: z.coerce.number().int().min(0).max(300).default(5),
  /** staging.crm.example.com only (29 Oct 2026): the owner may set the Payments collected figures by hand. Off everywhere else. */
  SHOWCASE: z.enum(['0', '1']).default('0').transform((v) => v === '1'),
  CORS_ORIGINS: z.string().optional().transform(v => v ? v.split(',').map(s => s.trim()) : undefined),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(overrides: Partial<Record<keyof Env, string>> = {}): Env {
  const r = schema.safeParse({ ...process.env, ...overrides });
  if (!r.success) {
    const issues = r.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  return r.data;
}
