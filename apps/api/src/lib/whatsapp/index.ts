import type { FastifyInstance } from 'fastify';
import type { whatsappConnections } from '@aoe/db';
import { graphProvider } from './graph.js';
import type { ProviderConfig, ProviderFactory, WhatsAppProvider } from './types.js';

export * from './types.js';
export { graphProvider } from './graph.js';
export { buildTemplateMessage, type CampaignParams, type HeaderParam, type ButtonParam } from './payload.js';
export { mergeTokens, type MergeContext } from './merge.js';
export { classifySendError, type SendErrorAction } from './errors.js';
export { TokenBucket, runPool } from './rate.js';

/**
 * Provider factory is process-wide so both API routes and job handlers (which receive the root
 * Fastify instance) resolve the same implementation; tests swap it with `setProviderFactory`.
 */
let factory: ProviderFactory = graphProvider;
export function setProviderFactory(f: ProviderFactory | null) { factory = f ?? graphProvider; }
export const makeProvider = (cfg: ProviderConfig): WhatsAppProvider => factory(cfg);

type ConnectionRow = Pick<typeof whatsappConnections.$inferSelect, 'provider' | 'phoneNumberId' | 'wabaId' | 'graphVersion' | 'apiBaseUrl' | 'accessTokenEnc' | 'crmApiKeyEnc'>;

/** Decrypts the connection's secrets and returns a provider for it. */
export function providerFor(app: FastifyInstance, c: ConnectionRow): WhatsAppProvider {
  return makeProvider({
    provider: c.provider, phoneNumberId: c.phoneNumberId, wabaId: c.wabaId, graphVersion: c.graphVersion, apiBaseUrl: c.apiBaseUrl,
    accessToken: app.cipher.decrypt(c.accessTokenEnc), crmApiKey: c.crmApiKeyEnc ? app.cipher.decrypt(c.crmApiKeyEnc) : null,
  });
}
