import { mergeTokens, type MergeContext } from './merge.js';
import type { TemplateComponent, TemplateComponentParameter, TemplateMessage } from './types.js';

export type HeaderParam =
  | { kind: 'text'; text: string }
  | { kind: 'image' | 'video' | 'document'; link?: string; mediaId?: string; filename?: string };
export interface ButtonParam { index: number; value: string }
export interface CampaignParams {
  bodyParams: string[] | Record<string, string>;
  headerParam?: HeaderParam | null;
  buttonParams?: ButtonParam[] | null;
}

export interface TemplateButton { index: number; type: string; text?: string; url?: string; has_param: boolean }
export interface TemplateShape {
  name: string; language: string; headerFormat: string; bodyParamCount: number; headerParamCount: number;
  paramStyle: string; buttons: TemplateButton[];
}

function bodyComponent(t: TemplateShape, p: CampaignParams, ctx: MergeContext): TemplateComponent | null {
  const params: TemplateComponentParameter[] = Array.isArray(p.bodyParams)
    ? p.bodyParams.map((v) => ({ type: 'text', text: mergeTokens(v, ctx) }))
    : Object.entries(p.bodyParams).map(([k, v]) => ({ type: 'text', parameter_name: k, text: mergeTokens(v, ctx) }));
  return params.length ? { type: 'body', parameters: params } : null;
}

function headerComponent(t: TemplateShape, p: CampaignParams, ctx: MergeContext, mediaId: string | null): TemplateComponent | null {
  const h = p.headerParam;
  if (!h) return null;
  if (h.kind === 'text') {
    if (t.headerParamCount === 0) return null;
    return { type: 'header', parameters: [{ type: 'text', text: mergeTokens(h.text, ctx) }] };
  }
  const ref = mediaId ?? h.mediaId ? { id: mediaId ?? h.mediaId } : { link: h.link };
  const param: TemplateComponentParameter = h.kind === 'document'
    ? { type: 'document', document: { ...ref, ...(h.filename ? { filename: h.filename } : {}) } }
    : h.kind === 'video' ? { type: 'video', video: ref } : { type: 'image', image: ref };
  return { type: 'header', parameters: [param] };
}

function buttonComponents(t: TemplateShape, p: CampaignParams, ctx: MergeContext): TemplateComponent[] {
  const out: TemplateComponent[] = [];
  for (const bp of p.buttonParams ?? []) {
    const btn = t.buttons.find((b) => b.index === bp.index);
    if (!btn || !btn.has_param) continue;
    const value = mergeTokens(bp.value, ctx);
    const type = btn.type.toUpperCase();
    if (type === 'URL') out.push({ type: 'button', sub_type: 'url', index: String(bp.index), parameters: [{ type: 'text', text: value }] });
    else if (type === 'QUICK_REPLY') out.push({ type: 'button', sub_type: 'quick_reply', index: String(bp.index), parameters: [{ type: 'payload', payload: value }] });
    else if (type === 'COPY_CODE') out.push({ type: 'button', sub_type: 'copy_code', index: String(bp.index), parameters: [{ type: 'coupon_code', coupon_code: value }] });
  }
  return out;
}

/** Builds the Meta `template` message for one recipient. `mediaId` overrides a header link when the asset was pre-uploaded. */
export function buildTemplateMessage(to: string, t: TemplateShape, p: CampaignParams, ctx: MergeContext, mediaId: string | null = null): TemplateMessage {
  const components: TemplateComponent[] = [];
  const header = headerComponent(t, p, ctx, mediaId);
  if (header) components.push(header);
  const body = bodyComponent(t, p, ctx);
  if (body) components.push(body);
  components.push(...buttonComponents(t, p, ctx));
  return { to: to.replace(/^\+/, ''), name: t.name, language: t.language, components };
}
