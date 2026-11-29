import type { MetaTemplate } from './types.js';
import type { TemplateButton } from './payload.js';

interface Component {
  type?: string; format?: string; text?: string;
  buttons?: { type?: string; text?: string; url?: string; example?: unknown }[];
  example?: { header_text_named_params?: unknown[]; body_text_named_params?: unknown[] };
}

export interface ParsedTemplate {
  headerFormat: string; headerText: string | null; bodyText: string | null; footerText: string | null;
  bodyParamCount: number; headerParamCount: number; paramStyle: 'positional' | 'named'; buttons: TemplateButton[];
}

const PARAM_RE = /\{\{\s*([\w]+)\s*\}\}/g;
const countParams = (text: string | undefined): number => new Set([...(text ?? '').matchAll(PARAM_RE)].map((m) => m[1])).size;

/** Derives the columns cached in `message_templates` from a Meta template's components. */
export function parseTemplate(t: MetaTemplate): ParsedTemplate {
  const comps = (t.components ?? []) as Component[];
  const header = comps.find((c) => c.type === 'HEADER');
  const body = comps.find((c) => c.type === 'BODY');
  const footer = comps.find((c) => c.type === 'FOOTER');
  const buttonsComp = comps.find((c) => c.type === 'BUTTONS');
  const headerFormat = (header?.format ?? 'NONE').toUpperCase();
  const headerParamCount = header ? (headerFormat === 'TEXT' ? countParams(header.text) : 1) : 0;
  const buttons: TemplateButton[] = (buttonsComp?.buttons ?? []).map((b, index) => {
    const type = (b.type ?? '').toUpperCase();
    const has_param = type === 'URL' ? /\{\{\s*\d+\s*\}\}/.test(b.url ?? '') : type === 'QUICK_REPLY' || type === 'COPY_CODE';
    return { index, type, ...(b.text ? { text: b.text } : {}), ...(b.url ? { url: b.url } : {}), has_param };
  });
  return {
    headerFormat, headerText: header?.text ?? null, bodyText: body?.text ?? null, footerText: footer?.text ?? null,
    bodyParamCount: countParams(body?.text), headerParamCount,
    paramStyle: t.parameter_format === 'NAMED' ? 'named' : 'positional', buttons,
  };
}
