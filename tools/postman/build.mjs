/**
 * Builds a Postman Collection v2.1 from the live OpenAPI document.
 * Usage: node tools/postman/build.mjs [openapi.json] [out.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';

const src = process.argv[2] ?? '/tmp/openapi.json';
const out = process.argv[3] ?? 'docs/crm.postman_collection.json';
const doc = JSON.parse(readFileSync(src, 'utf8'));
const schemas = doc.components?.schemas ?? {};

const deref = (s, seen = new Set()) => {
  if (!s || typeof s !== 'object') return s;
  if (s.$ref) {
    const name = s.$ref.split('/').pop();
    if (seen.has(name)) return {};
    return deref(schemas[name], new Set([...seen, name]));
  }
  return s;
};

/** Pick a believable sample value from the field name and its schema. */
function sample(name, schema, seen = new Set(), depth = 0) {
  if (depth > 6) return undefined; // the contact filter DSL is self-referential
  const s = deref(schema, seen) ?? {};
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  if (s.anyOf || s.oneOf) return sample(name, (s.anyOf ?? s.oneOf)[0], seen, depth + 1);
  const n = (name || '').toLowerCase();
  // Realistic values for the fields integrators touch most, so a request runs as-is.
  if (n === 'tags') return ['AOE - Gold Members'];
  if (n === 'customfields') return { lead_source: 'Facebook', utm_campaign: 'sep_webinar', city: 'Pune' };
  if (n === 'whatsapp' || n === 'whatsappmobile') return '9876543210';
  if (n === 'bodyparams') return ['{{contact.name}}', 'Today', '11:00 AM'];
  if (n === 'labelsuffix') return '23-09-2026-AOEWEB';
  if (n === 'connectionname') return '918201132173-WABA';
  if (n === 'templatename') return 'aoe_web_ivt_long_2025';
  if (n === 'batchlabel') return 'Batch-1-23-09-2026-AOEWEB';
  if (n === 'reason') return 'Unsubscribed via website';
  if (n === 'where') return { and: [{ field: 'lifecycle', op: 'eq', value: 'lead' }, { field: 'cf.lead_source', op: 'contains', value: 'Facebook' }] };
  switch (s.type) {
    case 'array': return [sample(name.replace(/s$/, ''), s.items ?? {}, seen, depth + 1)].filter(v => v !== undefined);
    case 'boolean': return false;
    case 'integer': case 'number':
      if (n.includes('limit')) return 50;
      if (n.includes('amount')) return 1499;
      if (n.includes('count') || n.includes('size')) return 1000;
      return 1;
    case 'object': {
      const o = {};
      for (const [k, v] of Object.entries(s.properties ?? {})) { const val = sample(k, v, seen, depth + 1); if (val !== undefined) o[k] = val; }
      if (!Object.keys(o).length && s.additionalProperties) o.key = 'value';
      return o;
    }
    default: {
      if (s.format === 'uuid' || n === 'id' || n.endsWith('id')) return '00000000-0000-0000-0000-000000000000';
      if (s.format === 'date-time' || n.endsWith('at')) return new Date().toISOString();
      if (n.includes('email')) return 'priya@example.com';
      if (n.includes('phone') || n.includes('mobile')) return '9876543210';
      if (n.includes('name')) return 'Priya Sharma';
      if (n.includes('url')) return 'https://example.com/hook';
      if (n.includes('password')) return 'change-me';
      if (n.includes('cursor')) return '';
      return 'string';
    }
  }
}

const TITLES = {
  contacts: 'Contacts', 'contacts-bulk': 'Contacts — bulk operations', 'contacts:notes': 'Contacts — notes',
  'contacts:activities': 'Contacts — activity timeline', 'contacts:enrolments': 'Contacts — course enrolments',
  'contacts:personal-information': 'Contacts — personal information', 'contacts:campaign-usage': 'Contacts — campaign usage',
  campaigns: 'Campaigns', batches: 'Batches (daily workflow)', connections: 'WhatsApp connections',
  suppressions: 'Suppression list', webhooks: 'Webhooks', webinars: 'Webinars', imports: 'Imports', exports: 'Exports',
  jobs: 'Background jobs', auth: 'Authentication (staff only)', users: 'Users', 'api-keys': 'API keys',
  'custom-fields': 'Custom fields', tags: 'Tags', courses: 'Courses', 'predefined-templates': 'Predefined templates',
  'meta-apps': 'Meta apps', settings: 'Settings', audit: 'Audit log', events: 'Events', system: 'Health',
  'webinar-tag-rules': 'Webinar tag rules', payments: 'Payments',
};

const folders = new Map();
let count = 0;

for (const [path, ops] of Object.entries(doc.paths ?? {})) {
  for (const [method, op] of Object.entries(ops)) {
    if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
    count++;
    const tag = (op.tags ?? ['other'])[0];
    const params = op.parameters ?? [];
    const query = params.filter(p => p.in === 'query').map(p => ({
      key: p.name,
      value: p.required ? String(sample(p.name, p.schema) ?? '') : '',
      description: p.description ?? (p.required ? 'required' : 'optional'),
      disabled: !p.required,
    }));
    const raw = `{{baseUrl}}${path}`.replace(/\{([^}]+)\}/g, ':$1');
    const variable = params.filter(p => p.in === 'path').map(p => ({
      key: p.name, value: String(sample(p.name, p.schema) ?? ''), description: p.description ?? '',
    }));

    const req = {
      method: method.toUpperCase(),
      header: [],
      url: {
        raw: query.length ? `${raw}?${query.filter(q => !q.disabled).map(q => `${q.key}=${q.value}`).join('&')}` : raw,
        host: ['{{baseUrl}}'],
        path: path.split('/').filter(Boolean).map(s => s.replace(/^\{(.+)\}$/, ':$1')),
        ...(query.length ? { query } : {}),
        ...(variable.length ? { variable } : {}),
      },
      description: op.description ?? op.summary ?? '',
    };

    const body = deref(op.requestBody?.content?.['application/json']?.schema);
    if (body) {
      req.header.push({ key: 'Content-Type', value: 'application/json' });
      req.body = { mode: 'raw', raw: JSON.stringify(sample('', body), null, 2), options: { raw: { language: 'json' } } };
    }
    if (op.requestBody?.content?.['multipart/form-data']) {
      req.body = { mode: 'formdata', formdata: [{ key: 'file', type: 'file', src: [] }] };
    }

    const name = op.summary || `${method.toUpperCase()} ${path.replace('/v1/', '')}`;
    if (!folders.has(tag)) folders.set(tag, []);
    folders.get(tag).push({ name, request: req, response: [] });
  }
}

const collection = {
  info: {
    name: 'WhatsApp Campaign CRM',
    description: [
      'Full API for the WhatsApp Campaign CRM.',
      '',
      '## Setup',
      '1. Open the collection **Variables** tab.',
      '2. Put your API key in `apiKey` (create one in the dashboard under Automation → API keys).',
      '3. `baseUrl` already points at production.',
      '',
      'Every request inherits the `x-api-key` header from collection auth, so nothing else is needed.',
      '',
      '## Notes',
      '- Phone numbers are accepted in any format and normalised to E.164.',
      '- Lists use keyset pagination: pass `cursor` from `pageInfo.nextCursor`.',
      '- Long operations return `202` with a `jobId`; poll `GET /v1/jobs/{id}`.',
      '- Errors are RFC 7807 problem+json and carry a `requestId`.',
      '',
      'Staff endpoints under Authentication use a JWT instead, not an API key.',
    ].join('\n'),
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  auth: { type: 'apikey', apikey: [
    { key: 'key', value: 'x-api-key', type: 'string' },
    { key: 'value', value: '{{apiKey}}', type: 'string' },
    { key: 'in', value: 'header', type: 'string' },
  ]},
  variable: [
    { key: 'baseUrl', value: 'https://api.crm.example.com', type: 'string' },
    { key: 'apiKey', value: '', type: 'string' },
  ],
  item: [...folders.entries()]
    .sort((a, b) => (TITLES[a[0]] ?? a[0]).localeCompare(TITLES[b[0]] ?? b[0]))
    .map(([tag, items]) => ({ name: TITLES[tag] ?? tag, item: items.sort((a, b) => a.name.localeCompare(b.name)) })),
};

writeFileSync(out, JSON.stringify(collection, null, 2));
console.log(`wrote ${out}: ${count} requests in ${folders.size} folders`);
