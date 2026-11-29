import type { MediaUpload, MetaTemplate, PhoneNumberHealth, ProviderConfig, ProviderError, SendResult, TemplateMessage, WhatsAppProvider } from './types.js';
import { getFetch } from '../http.js';

const TIMEOUT_MS = 15_000;
export const TEMPLATE_FIELDS = 'id,name,language,status,category,components,parameter_format';

interface GraphErrorBody { error?: { code?: number; error_subcode?: number; message?: string; type?: string; error_data?: { details?: string }; error_user_title?: string; error_user_msg?: string } }

function toProviderError(status: number, body: GraphErrorBody | null, fallback: string): ProviderError {
  const e = body?.error;
  return {
    code: e?.code ?? status, title: e?.error_user_title ?? e?.type ?? `http_${status}`,
    message: e?.message ?? e?.error_user_msg ?? fallback, details: e?.error_data?.details, httpStatus: status,
  };
}

interface MessagesBody { messages?: { id: string }[] }
/** Meta Cloud returns `MessagesBody` at the top level; wa.team nests it under `response`. */
type SendBody = MessagesBody & { response?: MessagesBody; message?: { queue_id?: string; message_status?: string } };

const networkError = (err: unknown): ProviderError => ({
  code: 0, title: 'network', message: err instanceof Error ? err.message : String(err), httpStatus: 0, network: true,
});

/**
 * Meta Graph-shaped WhatsApp client. `meta_cloud` talks to graph.facebook.com; `wateam` talks to the
 * same API through the wa.team proxy (`apiBaseUrl`) and adds the CRM api-key header when configured.
 */
export function graphProvider(cfg: ProviderConfig): WhatsAppProvider {
  const base = (cfg.apiBaseUrl ?? 'https://graph.facebook.com').replace(/\/+$/, '');
  const url = (path: string) => `${base}/${cfg.graphVersion}/${path}`;
  const headers = (): Record<string, string> => ({
    authorization: `Bearer ${cfg.accessToken}`, connection: 'keep-alive',
    ...(cfg.crmApiKey ? { 'x-api-key': cfg.crmApiKey } : {}),
  });

  async function call<T>(method: 'GET' | 'POST', path: string, body?: RequestInit['body'], extraHeaders: Record<string, string> = {}): Promise<{ ok: true; data: T } | { ok: false; error: ProviderError }> {
    let res: Response;
    try {
      res = await getFetch()(url(path), { method, headers: { ...headers(), ...extraHeaders }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) { return { ok: false, error: networkError(err) }; }
    const text = await res.text().catch(() => '');
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      const err = toProviderError(res.status, json as GraphErrorBody | null, text.slice(0, 300) || res.statusText);
      if (res.status >= 500) err.network = true;
      return { ok: false, error: err };
    }
    return { ok: true, data: json as T };
  }

  return {
    async sendTemplate(msg: TemplateMessage): Promise<SendResult> {
      const payload = {
        messaging_product: 'whatsapp', recipient_type: 'individual', to: msg.to, type: 'template',
        template: { name: msg.name, language: { code: msg.language }, components: msg.components },
      };
      const r = await call<SendBody>('POST', `${cfg.phoneNumberId}/messages`, JSON.stringify(payload), { 'content-type': 'application/json' });
      if (!r.ok) return r;
      // Meta Cloud answers `{ messages: [{ id }] }`. wa.team wraps the same body under `response` and
      // adds its own `message.queue_id`, so the Meta wamid is one level deeper.
      const wamid = r.data?.messages?.[0]?.id ?? r.data?.response?.messages?.[0]?.id;
      if (!wamid) return { ok: false, error: { code: 0, title: 'no_wamid', message: 'Provider returned no message id', httpStatus: 200 } };
      return { ok: true, wamid, queueId: r.data?.message?.queue_id ?? null };
    },

    async listTemplates(): Promise<MetaTemplate[]> {
      if (!cfg.wabaId) throw new Error('Connection has no WABA id');
      const out: MetaTemplate[] = [];
      let next: string | null = url(`${cfg.wabaId}/message_templates?fields=${TEMPLATE_FIELDS}&limit=500`);
      while (next) {
        const res: Response = await getFetch()(next, { headers: headers(), signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) throw new Error(`templates fetch failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
        const page = (await res.json()) as { data?: MetaTemplate[]; paging?: { next?: string } };
        out.push(...(page.data ?? []));
        next = page.paging?.next ?? null;
      }
      return out;
    },

    async getTemplate(id: string): Promise<MetaTemplate | null> {
      const r = await call<MetaTemplate>('GET', `${id}?fields=${TEMPLATE_FIELDS}`);
      return r.ok ? r.data : null;
    },

    async uploadMedia(m: MediaUpload) {
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', m.mime);
      form.append('file', new Blob([new Uint8Array(m.buffer)], { type: m.mime }), m.filename);
      const r = await call<{ id?: string }>('POST', `${cfg.phoneNumberId}/media`, form);
      if (!r.ok) return r;
      if (!r.data?.id) return { ok: false as const, error: { code: 0, title: 'no_media_id', message: 'Provider returned no media id', httpStatus: 200 } };
      return { ok: true as const, mediaId: r.data.id };
    },

    async getPhoneNumberHealth() {
      const r = await call<{ display_phone_number?: string; verified_name?: string; quality_rating?: string; messaging_limit_tier?: string; name_status?: string }>(
        'GET', `${cfg.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier,name_status`);
      if (!r.ok) return r;
      const health: PhoneNumberHealth = {
        displayPhone: r.data.display_phone_number, verifiedName: r.data.verified_name, qualityRating: r.data.quality_rating,
        messagingTier: r.data.messaging_limit_tier, nameStatus: r.data.name_status,
      };
      return { ok: true as const, health };
    },
  };
}
