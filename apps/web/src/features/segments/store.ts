"use client";

import { createLocalStore } from "@/lib/local-store";
import type { ContactLifecycle } from "@/lib/api/dto";
import { isFilterNode, type FilterNode } from "@/features/contacts/filter-dsl";

/** A saved view of /contacts: a filter (and optional lifecycle tab), kept in this browser. */
export interface SavedFilter {
  id: string;
  name: string;
  where: FilterNode;
  lifecycle: ContactLifecycle | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

const isSaved = (v: unknown): v is SavedFilter => {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === "string" && typeof o.name === "string" && isFilterNode(o.where) && typeof o.pinned === "boolean";
};
const isList = (v: unknown): v is SavedFilter[] => Array.isArray(v) && v.every(isSaved);

export const savedFiltersStore = createLocalStore<SavedFilter[]>("aoe.contacts.savedFilters.v1", [], isList);

const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const savedFilters = {
  use: savedFiltersStore.use,
  add(input: { name: string; where: FilterNode; lifecycle: ContactLifecycle | null; pinned?: boolean }): SavedFilter {
    const now = new Date().toISOString();
    const item: SavedFilter = { id: newId(), name: input.name.trim(), where: input.where, lifecycle: input.lifecycle, pinned: input.pinned ?? false, createdAt: now, updatedAt: now };
    savedFiltersStore.update((prev) => [item, ...prev]);
    return item;
  },
  update(id: string, patch: Partial<Pick<SavedFilter, "name" | "where" | "lifecycle" | "pinned">>) {
    savedFiltersStore.update((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch, updatedAt: new Date().toISOString() } : s)));
  },
  remove(id: string) {
    savedFiltersStore.update((prev) => prev.filter((s) => s.id !== id));
  },
  togglePin(id: string) {
    savedFiltersStore.update((prev) => prev.map((s) => (s.id === id ? { ...s, pinned: !s.pinned } : s)));
  },
};

/** `/contacts?...` URL that re-applies a saved filter. */
export function savedFilterHref(s: SavedFilter): string {
  const params = new URLSearchParams();
  if (s.lifecycle) params.set("lifecycle", s.lifecycle);
  params.set("f", JSON.stringify(s.where));
  params.set("segment", s.id);
  return `/contacts?${params.toString()}`;
}
