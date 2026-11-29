"use client";

import { useCallback, useMemo } from "react";
import { createLocalStore } from "@/lib/local-store";
import type { CustomFieldDto } from "@/lib/api/dto";
import { useMe } from "@/features/auth/hooks";

export interface ColumnMeta {
  id: string;
  label: string;
  /** `cf.<key>` columns are requested through `fields` on the query. */
  customFieldKey?: string;
  isSensitive?: boolean;
}

export const SYSTEM_COLUMNS: ColumnMeta[] = [
  { id: "name", label: "Name" },
  { id: "phone", label: "Phone" },
  { id: "email", label: "Email" },
  { id: "lifecycle", label: "Lifecycle" },
  { id: "tags", label: "Tags" },
  { id: "waBatchLabel", label: "Batch label" },
  { id: "lastWaExportAt", label: "Last exported" },
  { id: "waExportCount", label: "Export count" },
  { id: "suppressed", label: "Suppressed" },
  { id: "createdAt", label: "Created" },
  { id: "updatedAt", label: "Updated" },
];

const DEFAULT_VISIBLE = ["name", "phone", "email", "lifecycle", "tags", "createdAt"];

/** Custom fields flagged `showInTable` are visible by default until the user picks their own set. */
export function defaultVisible(customFields: CustomFieldDto[]): string[] {
  return [...DEFAULT_VISIBLE, ...customFields.filter((d) => d.showInTable).map((d) => `cf.${d.key}`)];
}

export function customFieldColumns(customFields: CustomFieldDto[]): ColumnMeta[] {
  return customFields.filter((d) => !d.archivedAt).map((d) => ({ id: `cf.${d.key}`, label: d.label, customFieldKey: d.key, isSensitive: d.isSensitive }));
}

interface Prefs {
  visible: string[] | null;
}
const isPrefs = (v: unknown): v is Prefs => !!v && typeof v === "object" && ("visible" in v ? (v as Prefs).visible === null || Array.isArray((v as Prefs).visible) : false);

const stores = new Map<string, ReturnType<typeof createLocalStore<Prefs>>>();
const storeFor = (userId: string) => {
  let s = stores.get(userId);
  if (!s) {
    s = createLocalStore<Prefs>(`aoe.contacts.columns.v1:${userId}`, { visible: null }, isPrefs);
    stores.set(userId, s);
  }
  return s;
};

/** Visible column ids for the signed-in user (localStorage), falling back to defaults + `showInTable` fields. */
export function useColumnPrefs(customFields: CustomFieldDto[]) {
  const { data: me } = useMe();
  const store = storeFor(me?.id ?? "anon");
  const prefs = store.use();
  const all = useMemo(() => [...SYSTEM_COLUMNS, ...customFieldColumns(customFields)], [customFields]);
  const visible = useMemo(() => {
    const ids = prefs.visible ?? defaultVisible(customFields);
    const known = new Set(all.map((c) => c.id));
    return ids.filter((id) => known.has(id));
  }, [prefs.visible, customFields, all]);

  const setVisible = useCallback((ids: string[]) => store.set({ visible: ids }), [store]);
  const toggle = useCallback(
    (id: string, on: boolean) => {
      const next = on ? [...visible.filter((v) => v !== id), id] : visible.filter((v) => v !== id);
      store.set({ visible: all.filter((c) => next.includes(c.id)).map((c) => c.id) });
    },
    [visible, all, store],
  );
  const reset = useCallback(() => store.set({ visible: null }), [store]);

  return { all, visible, setVisible, toggle, reset, isCustom: prefs.visible !== null };
}
