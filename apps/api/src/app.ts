import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import type pg from 'pg';
import { loadEnv, type Env } from './config/env.js';
import { makeCipher, type Cipher } from './lib/crypto.js';
import { makeMailer, type Mailer } from './lib/mail.js';
import rateLimit from '@fastify/rate-limit';
import dbPlugin from './plugins/db.js';
import errorsPlugin from './plugins/errors.js';
import openapiPlugin from './plugins/openapi.js';
import authPlugin from './plugins/auth.js';
import apiKeyRateLimitPlugin from './plugins/api-key-rate-limit.js';
import bossPlugin from './plugins/boss.js';
import healthRoutes from './modules/health/routes.js';
import { registerModules } from './modules/index.js';

declare module 'fastify' {
  interface FastifyInstance { config: Env; cipher: Cipher; mailer: Mailer }
}

export interface BuildAppOptions { env?: Env; pool?: pg.Pool; logger?: boolean; mailer?: Mailer; startBoss?: boolean }

export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const env = opts.env ?? loadEnv();
  const app = Fastify({
    logger: opts.logger === false ? false : {
      level: env.LOG_LEVEL,
      ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } } } : {}),
      redact: ['req.headers.authorization', 'req.headers["x-api-key"]', 'req.headers.cookie'],
    },
    genReqId: () => crypto.randomUUID(),
    trustProxy: true,
    bodyLimit: 10 * 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate('config', env);
  app.decorate('cipher', makeCipher(env.TOKEN_ENCRYPTION_KEY));
  app.decorate('mailer', opts.mailer ?? makeMailer(env, app.log));

  await app.register(sensible);
  await app.register(rateLimit, { global: false });
  await app.register(cookie);
  await app.register(cors, { origin: env.CORS_ORIGINS ?? [env.PUBLIC_WEB_URL], credentials: true });
  await app.register(dbPlugin, { connectionString: env.DATABASE_URL, pool: opts.pool });
  await app.register(errorsPlugin);
  await app.register(openapiPlugin);
  await app.register(authPlugin, { jwtSecret: env.JWT_SECRET, accessTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS });
  await app.register(apiKeyRateLimitPlugin);
  await app.register(bossPlugin, { connectionString: env.DATABASE_URL, schema: env.PGBOSS_SCHEMA, start: opts.startBoss ?? true });
  app.addHook('onSend', async (req, reply) => { reply.header('x-request-id', req.id); });

  await app.register(healthRoutes);
  await app.register(registerModules, { prefix: '/v1' });
  return app;
}
