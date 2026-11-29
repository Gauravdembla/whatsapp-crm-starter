import { CONTACT_LIFECYCLES } from "@aoe/shared";
import type { CustomFieldDto } from "@/lib/api/dto";

/** Mirrors `apps/api/src/modules/contacts/schemas.ts` (`filterNode`) — the DSL accepted by `POST /v1/contacts/query` and bulk targets. */
export const FILTER_OPS = [
  "eq", "neq", "in", "not_in", "contains", "not_contains", "starts_with", "ends_with", "is_empty", "is_not_empty",
  "exists", "not_exists", "gt", "gte", "lt", "lte", "between", "has_any", "has_all", "has_none",
] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export interface FilterCondition {
  field: string;
  op: FilterOp;
  value?: unknown;
}
export interface AndGroup {
  and: FilterNode[];
}
export interface OrGroup {
  or: FilterNode[];
}
export type FilterGroup = AndGroup | OrGroup;
export type FilterNode = FilterGroup | FilterCondition;

export const MAX_DEPTH = 3;
export const MAX_CONDITIONS = 20;

export const isGroup = (n: FilterNode): n is FilterGroup => "and" in n || "or" in n;
export const groupChildren = (g: FilterGroup): FilterNode[] => ("and" in g ? g.and : g.or);
export const groupKind = (g: FilterGroup): "and" | "or" => ("and" in g ? "and" : "or");
export const makeGroup = (kind: "and" | "or", children: FilterNode[]): FilterGroup => (kind === "and" ? { and: children } : { or: children });

// ---------- field catalogue ----------
export type FieldKind = "text" | "number" | "date" | "datetime" | "boolean" | "enum" | "tags" | "phone";
export type FieldGroup = "System" | "Engagement" | "Payments" | "Custom fields" | "Tags";

export interface FieldMeta {
  id: string;
  label: string;
  kind: FieldKind;
  group: FieldGroup;
  options?: readonly string[];
  /** jsonb-backed custom fields also support exists / not_exists. */
  supportsExists?: boolean;
  isSensitive?: boolean;
}

export const SYSTEM_FIELDS: FieldMeta[] = [
  { id: "name", label: "Name", kind: "text", group: "System" },
  { id: "email", label: "Email", kind: "text", group: "System" },
  { id: "phone", label: "Phone", kind: "phone", group: "System" },
  { id: "lifecycle", label: "Lifecycle", kind: "enum", group: "System", options: CONTACT_LIFECYCLES },
  { id: "tags", label: "Tags", kind: "tags", group: "Tags" },
  { id: "suppressed", label: "Suppressed", kind: "boolean", group: "System" },
  { id: "wa_exported", label: "Used in a campaign", kind: "boolean", group: "System" },
  { id: "wa_batch_label", label: "Batch label", kind: "text", group: "System" },
  { id: "last_wa_export_at", label: "Last exported at", kind: "datetime", group: "System" },
  { id: "created_at", label: "Created at", kind: "datetime", group: "System" },
  { id: "updated_at", label: "Updated at", kind: "datetime", group: "System" },
  // WhatsApp engagement, counted the same way whether this CRM or another sender delivered it.
  { id: "replied", label: "Has replied", kind: "boolean", group: "Engagement" },
  { id: "reply_text", label: "Reply says", kind: "text", group: "Engagement" },
  { id: "wa_sent", label: "Messages sent", kind: "number", group: "Engagement" },
  { id: "wa_delivered", label: "Messages delivered", kind: "number", group: "Engagement" },
  { id: "wa_read", label: "Messages read", kind: "number", group: "Engagement" },
  { id: "wa_failed", label: "Messages failed", kind: "number", group: "Engagement" },
  { id: "last_delivered_at", label: "Last delivered at", kind: "datetime", group: "Engagement" },
  { id: "last_read_at", label: "Last read at", kind: "datetime", group: "Engagement" },
  { id: "last_failed_at", label: "Last failed at", kind: "datetime", group: "Engagement" },
  { id: "last_replied_at", label: "Last replied at", kind: "datetime", group: "Engagement" },
  // Money. A contact who has never paid counts as zero rather than dropping out of a comparison.
  { id: "payment_total", label: "Total paid (₹)", kind: "number", group: "Payments" },
  { id: "payment_count", label: "Number of payments", kind: "number", group: "Payments" },
  { id: "last_payment_at", label: "Last paid at", kind: "datetime", group: "Payments" },
  { id: "payment_product", label: "Bought (product)", kind: "text", group: "Payments" },
  { id: "payment_provider", label: "Paid via", kind: "text", group: "Payments" },
];

const CF_KIND: Record<CustomFieldDto["type"], FieldKind> = { string: "text", number: "number", date: "date", datetime: "datetime", boolean: "boolean" };

export function customFieldMeta(def: CustomFieldDto): FieldMeta {
  return {
    id: `cf.${def.key}`,
    label: def.label,
    kind: def.options?.length ? "enum" : CF_KIND[def.type],
    group: "Custom fields",
    options: def.options ?? undefined,
    supportsExists: def.storage === "jsonb",
    isSensitive: def.isSensitive,
  };
}

export function buildFieldCatalogue(customFields: CustomFieldDto[] | undefined): FieldMeta[] {
  return [...SYSTEM_FIELDS, ...(customFields ?? []).filter((d) => !d.archivedAt).map(customFieldMeta)];
}

export const findField = (catalogue: FieldMeta[], id: string) => catalogue.find((f) => f.id === id);

// ---------- operators ----------
const OPS_BY_KIND: Record<FieldKind, FilterOp[]> = {
  text: ["eq", "neq", "contains", "not_contains", "starts_with", "ends_with", "in", "not_in", "is_empty", "is_not_empty"],
  phone: ["eq", "neq", "starts_with", "contains", "in", "not_in", "is_empty", "is_not_empty"],
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "between", "in", "not_in", "is_empty", "is_not_empty"],
  date: ["eq", "gt", "gte", "lt", "lte", "between", "is_empty", "is_not_empty"],
  datetime: ["gt", "gte", "lt", "lte", "between", "is_empty", "is_not_empty"],
  boolean: ["eq", "neq"],
  enum: ["eq", "neq", "in", "not_in"],
  tags: ["has_any", "has_all", "has_none", "is_empty", "is_not_empty"],
};

export function operatorsFor(field: FieldMeta): FilterOp[] {
  const base = OPS_BY_KIND[field.kind];
  if (field.group === "Custom fields" && field.kind === "boolean") return [...base, "is_empty", "is_not_empty"];
  if (field.supportsExists) return [...base, "exists", "not_exists"];
  return base;
}

export const OP_LABELS: Record<FilterOp, string> = {
  eq: "is", neq: "is not", in: "is any of", not_in: "is none of", contains: "contains", not_contains: "doesn't contain",
  starts_with: "starts with", ends_with: "ends with", is_empty: "is empty", is_not_empty: "is not empty",
  exists: "is set", not_exists: "is not set", gt: "after / more than", gte: "on or after / at least", lt: "before / less than",
  lte: "on or before / at most", between: "between", has_any: "has any of", has_all: "has all of", has_none: "has none of",
};

export type ValueArity = "none" | "one" | "list" | "range";
export function valueArity(op: FilterOp): ValueArity {
  if (op === "is_empty" || op === "is_not_empty" || op === "exists" || op === "not_exists") return "none";
  if (op === "in" || op === "not_in" || op === "has_any" || op === "has_all" || op === "has_none") return "list";
  if (op === "between") return "range";
  return "one";
}

/** Default operator when a field is picked. */
export function defaultOp(field: FieldMeta): FilterOp {
  if (field.kind === "tags") return "has_any";
  if (field.kind === "text" || field.kind === "phone") return "contains";
  if (field.kind === "datetime") return "gte";
  return "eq";
}

export function defaultValue(field: FieldMeta, op: FilterOp): unknown {
  const arity = valueArity(op);
  if (arity === "none") return undefined;
  if (arity === "list") return [];
  if (arity === "range") return ["", ""];
  if (field.kind === "boolean") return true;
  if (field.kind === "enum") return field.options?.[0] ?? "";
  return "";
}

// ---------- completeness / normalisation ----------
const present = (v: unknown) => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");

export function isConditionComplete(c: FilterCondition): boolean {
  if (!c.field || !c.op) return false;
  const arity = valueArity(c.op);
  if (arity === "none") return true;
  if (arity === "list") return Array.isArray(c.value) && c.value.length > 0;
  if (arity === "range") return Array.isArray(c.value) && c.value.length === 2 && c.value.every(present);
  return present(c.value);
}

/** Drops incomplete conditions and empty groups; returns undefined when nothing is left. Collapses single-child groups. */
export function toApiFilter(node: FilterNode | null | undefined): FilterNode | undefined {
  if (!node) return undefined;
  if (!isGroup(node)) return isConditionComplete(node) ? normaliseCondition(node) : undefined;
  const children = groupChildren(node).map(toApiFilter).filter((c): c is FilterNode => c !== undefined);
  if (!children.length) return undefined;
  if (children.length === 1) return children[0];
  return makeGroup(groupKind(node), children);
}

function normaliseCondition(c: FilterCondition): FilterCondition {
  const arity = valueArity(c.op);
  if (arity === "none") return { field: c.field, op: c.op };
  if (arity === "list") return { field: c.field, op: c.op, value: (c.value as unknown[]).map((v) => (typeof v === "string" ? v.trim() : v)) };
  if (typeof c.value === "string") return { field: c.field, op: c.op, value: c.value.trim() };
  return c;
}

export function countConditions(node: FilterNode | null | undefined): number {
  if (!node) return 0;
  if (!isGroup(node)) return isConditionComplete(node) ? 1 : 0;
  return groupChildren(node).reduce((n, c) => n + countConditions(c), 0);
}

export function nodeDepth(node: FilterNode): number {
  if (!isGroup(node)) return 0;
  return 1 + Math.max(0, ...groupChildren(node).map(nodeDepth));
}

/** Loose structural check for values coming from the URL or localStorage. */
export function isFilterNode(v: unknown, depth = 1): v is FilterNode {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  if (Array.isArray(o.and) || Array.isArray(o.or)) {
    if (depth > MAX_DEPTH) return false;
    const kids = (o.and ?? o.or) as unknown[];
    return kids.every((k) => isFilterNode(k, depth + 1));
  }
  return typeof o.field === "string" && typeof o.op === "string" && (FILTER_OPS as readonly string[]).includes(o.op);
}

export const emptyFilter = (): AndGroup => ({ and: [] });
/** Bulk targets need a `where`; this one matches every live contact. */
export const MATCH_ALL: FilterCondition = { field: "id", op: "is_not_empty" };

/**
 * Search-as-you-type as DSL, mirroring the API's `searchPredicate` branches so every
 * form stays index-backed: digits → phone prefix, `@` → email prefix, short → name prefix,
 * otherwise trigram contains on name / email.
 */
export function searchToFilter(raw: string): FilterNode | undefined {
  const q = raw.trim();
  if (!q) return undefined;
  if (/^\+?\d[\d\s-]*$/.test(q)) {
    const digits = q.replace(/\D/g, "");
    const national = digits.replace(/^91(?=\d{10}$)/, "");
    const prefix: FilterCondition = { field: "phone", op: "starts_with", value: national };
    return digits.length >= 10 ? { or: [prefix, { field: "phone", op: "eq", value: digits }] } : prefix;
  }
  if (q.includes("@")) {
    const lower = q.toLowerCase();
    const prefix: FilterCondition = { field: "email", op: "starts_with", value: lower };
    return lower.length >= 3 ? { or: [prefix, { field: "email", op: "contains", value: lower }] } : prefix;
  }
  if (q.length < 3) return { field: "name", op: "starts_with", value: q };
  return { or: [{ field: "name", op: "contains", value: q }, { field: "email", op: "contains", value: q }] };
}

/** Combines the lifecycle tab, the search box and the builder into one API filter. */
export function composeFilter(parts: { lifecycle?: string | null; search?: string; leadSources?: string[]; where?: FilterNode | null }): FilterNode | undefined {
  const and: FilterNode[] = [];
  if (parts.lifecycle && parts.lifecycle !== "all") and.push({ field: "lifecycle", op: "eq", value: parts.lifecycle });
  const ls = parts.leadSources ?? [];
  // Both columns, matching the audience builder's own lead-source rule.
  if (ls.length) and.push({ or: [{ field: "cf.lead_source", op: "in", value: ls }, { field: "cf.primary_lead_source", op: "in", value: ls }] });
  const s = searchToFilter(parts.search ?? "");
  if (s) and.push(s);
  const w = toApiFilter(parts.where ?? undefined);
  if (w) and.push(w);
  if (!and.length) return undefined;
  return and.length === 1 ? and[0] : { and };
}

// ---------- human summary ----------
function describeValue(c: FilterCondition, field: FieldMeta | undefined): string {
  const arity = valueArity(c.op);
  if (arity === "none") return "";
  if (Array.isArray(c.value)) return arity === "range" ? `${c.value[0]} and ${c.value[1]}` : c.value.map(String).join(", ");
  if (field?.kind === "boolean") return c.value ? "yes" : "no";
  return String(c.value ?? "");
}

export function describeFilter(node: FilterNode | undefined, catalogue: FieldMeta[]): string {
  if (!node) return "All contacts";
  if (!isGroup(node)) {
    const f = findField(catalogue, node.field);
    return `${f?.label ?? node.field} ${OP_LABELS[node.op]} ${describeValue(node, f)}`.trim();
  }
  const kids = groupChildren(node).map((k) => describeFilter(k, catalogue));
  const joined = kids.join(groupKind(node) === "and" ? " and " : " or ");
  return kids.length > 1 ? `(${joined})` : joined;
}
