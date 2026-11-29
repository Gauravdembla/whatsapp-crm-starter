import type { messageTemplates } from '@aoe/db';
import { badRequest } from '../../lib/errors.js';
import type { CampaignParams, TemplateButton, TemplateShape } from '../../lib/whatsapp/payload.js';

type TemplateRow = typeof messageTemplates.$inferSelect;

export function templateShape(t: TemplateRow): TemplateShape {
  return {
    name: t.name, language: t.language, headerFormat: t.headerFormat, bodyParamCount: t.bodyParamCount, headerParamCount: t.headerParamCount,
    paramStyle: t.paramStyle, buttons: (t.buttons as TemplateButton[]) ?? [],
  };
}

/** Snapshot stored on the campaign so sends keep working if the template cache changes later. */
export function templateSnapshot(t: TemplateRow): Record<string, unknown> {
  return { ...templateShape(t), id: t.id, metaTemplateId: t.metaTemplateId, headerText: t.headerText, bodyText: t.bodyText, footerText: t.footerText, category: t.category };
}

const checkText = (v: string, where: string, errors: string[]) => {
  if (v.length > 1024) errors.push(`${where}: text parameters must be at most 1024 characters`);
  if (/[\r\n]/.test(v)) errors.push(`${where}: text parameters must not contain newlines`);
};

/** Validates campaign parameters against the template (param counts, header kind, buttons, text rules). */
export function validateParams(t: TemplateShape, p: CampaignParams): void {
  const errors: string[] = [];
  const bodyValues = Array.isArray(p.bodyParams) ? p.bodyParams : Object.values(p.bodyParams);
  if (Array.isArray(p.bodyParams) && t.paramStyle === 'named' && t.bodyParamCount > 0) errors.push('bodyParams: template uses named parameters; pass an object');
  if (!Array.isArray(p.bodyParams) && t.paramStyle === 'positional' && t.bodyParamCount > 0) errors.push('bodyParams: template uses positional parameters; pass an array');
  if (bodyValues.length !== t.bodyParamCount) errors.push(`bodyParams: template expects ${t.bodyParamCount} body parameter(s), got ${bodyValues.length}`);
  bodyValues.forEach((v, i) => checkText(v, `bodyParams[${i}]`, errors));

  const h = p.headerParam ?? null;
  const fmt = t.headerFormat.toUpperCase();
  if (fmt === 'NONE' && h) errors.push('headerParam: template has no header');
  else if (fmt === 'TEXT') {
    if (t.headerParamCount > 0 && (!h || h.kind !== 'text')) errors.push('headerParam: template header is text and requires a text parameter');
    if (h && h.kind !== 'text') errors.push('headerParam: template header is text');
    if (h?.kind === 'text') checkText(h.text, 'headerParam.text', errors);
  } else if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(fmt)) {
    if (!h || h.kind !== fmt.toLowerCase()) errors.push(`headerParam: template header is ${fmt}; provide kind '${fmt.toLowerCase()}' with a link or mediaId`);
  } else if (h) errors.push(`headerParam: unsupported header format ${fmt}`);

  const seen = new Set<number>();
  for (const bp of p.buttonParams ?? []) {
    const btn = t.buttons.find((b) => b.index === bp.index);
    if (!btn) { errors.push(`buttonParams[${bp.index}]: template has no button at index ${bp.index}`); continue; }
    if (!btn.has_param) errors.push(`buttonParams[${bp.index}]: button '${btn.text ?? btn.type}' takes no parameter`);
    if (seen.has(bp.index)) errors.push(`buttonParams[${bp.index}]: duplicate index`);
    seen.add(bp.index);
    checkText(bp.value, `buttonParams[${bp.index}]`, errors);
  }
  for (const btn of t.buttons) {
    if (btn.has_param && btn.type.toUpperCase() !== 'QUICK_REPLY' && !seen.has(btn.index)) errors.push(`buttonParams: button ${btn.index} (${btn.type}) requires a value`);
  }
  if (errors.length) throw badRequest('Campaign parameters do not match the template', { errors });
}
