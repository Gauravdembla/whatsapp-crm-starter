"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CONTACT_LIFECYCLES } from "@aoe/shared";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { queryKeys } from "@/lib/query-keys";
import type {
  ActivityType,
  ContactLifecycle,
  ContactSort,
  CreateContactBody,
  CreateEnrolmentBody,
  CreateNoteBody,
  PatchContactBody,
  PatchNoteBody,
  PutPersonalInformationBody,
} from "@/lib/api/dto";
import { contactsApi } from "./api";
import type { FilterNode } from "./filter-dsl";

export const PAGE_SIZE = 100;

export function useFreshCount() {
  return useQuery({ queryKey: queryKeys.contacts.freshCount(), queryFn: contactsApi.freshCount, staleTime: 60_000 });
}

export interface ContactsListParams {
  where?: FilterNode;
  sort: ContactSort;
  fields: string[];
  limit?: number;
}

/** Keyset-paged contact list via the filter DSL (`POST /contacts/query`). Pages append; the count rides on the first page. */
export function useContactsQuery(params: ContactsListParams, enabled = true) {
  const { where, sort, fields, limit = PAGE_SIZE } = params;
  return useInfiniteQuery({
    queryKey: queryKeys.contacts.query({ where: where ?? null, sort, fields, limit }),
    queryFn: ({ pageParam }) =>
      contactsApi.query({ where, sort, fields, limit, count: pageParam ? "none" : "estimate", ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    enabled,
    staleTime: 15_000,
  });
}

/** Live count for a filter — debounce the `where` upstream. */
export function useContactCount(where: FilterNode | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.contacts.count({ where: where ?? null }),
    queryFn: () => contactsApi.count(where),
    enabled,
    staleTime: 15_000,
    placeholderData: (prev) => prev,
  });
}

/** `null` when the API gave no count — shown as "—", never as 0. */
export interface LifecycleCounts {
  total: number | null;
  totalIsExact: boolean;
  byLifecycle: Record<ContactLifecycle, { count: number | null; isExact: boolean }>;
}

/** One `limit=1&count=estimate` list call per lifecycle plus the unfiltered total — cheap on the `contact_counts` table. */
export function useLifecycleCounts() {
  return useQuery({
    queryKey: queryKeys.contacts.lifecycleCounts(),
    queryFn: async (): Promise<LifecycleCounts> => {
      const [all, ...per] = await Promise.all([
        contactsApi.list({ limit: 1, count: "estimate" }),
        ...CONTACT_LIFECYCLES.map((lifecycle) => contactsApi.list({ limit: 1, count: "estimate", lifecycle })),
      ]);
      const byLifecycle = Object.fromEntries(
        CONTACT_LIFECYCLES.map((l, i) => [l, { count: per[i]?.pageInfo.count ?? null, isExact: per[i]?.pageInfo.countIsExact ?? false }]),
      ) as LifecycleCounts["byLifecycle"];
      return { total: all.pageInfo.count ?? null, totalIsExact: all.pageInfo.countIsExact, byLifecycle };
    },
    staleTime: 60_000,
  });
}

/** Planner estimate of suppressed contacts (one EXPLAIN on the partial index). */
export function useSuppressedCount() {
  return useQuery({
    queryKey: queryKeys.contacts.count({ where: { field: "suppressed", op: "eq", value: true } }),
    queryFn: () => contactsApi.count({ field: "suppressed", op: "eq", value: true }),
    staleTime: 60_000,
  });
}

export function useContact(id: string | null) {
  return useQuery({ queryKey: queryKeys.contacts.detail(id ?? ""), queryFn: () => contactsApi.get(id as string), enabled: id !== null });
}

function useInvalidateContact() {
  const qc = useQueryClient();
  return (id?: string) => {
    if (id) void qc.invalidateQueries({ queryKey: queryKeys.contacts.detail(id) });
    void qc.invalidateQueries({ queryKey: queryKeys.contacts.query({}).slice(0, 2) });
    void qc.invalidateQueries({ queryKey: queryKeys.contacts.count({}).slice(0, 2) });
    void qc.invalidateQueries({ queryKey: queryKeys.contacts.lifecycleCounts() });
  };
}

export function useCreateContact() {
  const invalidate = useInvalidateContact();
  return useMutation({
    mutationFn: ({ body, upsert }: { body: CreateContactBody; upsert?: boolean }) => contactsApi.create(body, { upsert }),
    onSuccess: () => invalidate(),
  });
}

export function usePatchContact(id: string) {
  const invalidate = useInvalidateContact();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PatchContactBody) => contactsApi.patch(id, body),
    // A form can be scrolled away from its own error, so say it once where it cannot be missed.
    onError: (e) => toast.error(errorMessage(e)),
    onSuccess: (c) => {
      qc.setQueryData(queryKeys.contacts.detail(id), c);
      invalidate();
      void qc.invalidateQueries({ queryKey: queryKeys.contacts.activities(id) });
    },
  });
}

export function useDeleteContact() {
  const invalidate = useInvalidateContact();
  return useMutation({ mutationFn: (id: string) => contactsApi.remove(id), onSuccess: (_r, id) => invalidate(id) });
}

export function useRestoreContact() {
  const invalidate = useInvalidateContact();
  return useMutation({ mutationFn: (id: string) => contactsApi.restore(id), onSuccess: (_r, id) => invalidate(id) });
}

export function useSetContactTags(id: string) {
  const invalidate = useInvalidateContact();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tags: string[]) => contactsApi.setTags(id, tags),
    onSuccess: () => {
      invalidate(id);
      void qc.invalidateQueries({ queryKey: queryKeys.contacts.activities(id) });
      void qc.invalidateQueries({ queryKey: queryKeys.tags.all });
    },
  });
}

// ---------- notes ----------
export function useNotes(id: string) {
  return useQuery({ queryKey: queryKeys.contacts.notes(id), queryFn: () => contactsApi.notes.list(id) });
}

function useInvalidateNotes(id: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.contacts.notes(id) });
    void qc.invalidateQueries({ queryKey: queryKeys.contacts.activities(id) });
  };
}

export function useCreateNote(id: string) {
  const invalidate = useInvalidateNotes(id);
  return useMutation({ mutationFn: (body: CreateNoteBody) => contactsApi.notes.create(id, body), onSuccess: invalidate });
}
export function usePatchNote(id: string) {
  const invalidate = useInvalidateNotes(id);
  return useMutation({ mutationFn: ({ noteId, body }: { noteId: string; body: PatchNoteBody }) => contactsApi.notes.patch(id, noteId, body), onSuccess: invalidate });
}
export function useDeleteNote(id: string) {
  const invalidate = useInvalidateNotes(id);
  return useMutation({ mutationFn: (noteId: string) => contactsApi.notes.remove(id, noteId), onSuccess: invalidate });
}

// ---------- activities ----------
export function useActivities(id: string, type?: ActivityType) {
  return useInfiniteQuery({
    queryKey: queryKeys.contacts.activities(id, type),
    queryFn: ({ pageParam }) => contactsApi.activities(id, { limit: 50, type, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
  });
}

// ---------- enrolments ----------
export function useEnrolments(id: string) {
  return useQuery({ queryKey: queryKeys.contacts.enrolments(id), queryFn: () => contactsApi.enrolments.list(id) });
}
export function useEnrol(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateEnrolmentBody) => contactsApi.enrolments.create(id, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.contacts.enrolments(id) });
      void qc.invalidateQueries({ queryKey: queryKeys.contacts.activities(id) });
      void qc.invalidateQueries({ queryKey: queryKeys.courses.all });
    },
  });
}
export function useUnenrol(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enrolmentId: string) => contactsApi.enrolments.remove(id, enrolmentId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.contacts.enrolments(id) });
      void qc.invalidateQueries({ queryKey: queryKeys.courses.all });
    },
  });
}

// ---------- personal information / campaign usage ----------
export function usePersonalInformation(id: string) {
  return useQuery({ queryKey: queryKeys.contacts.personalInformation(id), queryFn: () => contactsApi.personalInformation.get(id) });
}
export function usePutPersonalInformation(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PutPersonalInformationBody) => contactsApi.personalInformation.put(id, body),
    onSuccess: (pi) => qc.setQueryData(queryKeys.contacts.personalInformation(id), pi),
  });
}
export function useCampaignUsage(id: string) {
  return useQuery({ queryKey: queryKeys.contacts.campaignUsage(id), queryFn: () => contactsApi.campaignUsage(id) });
}

/** Every WhatsApp message to this contact — ours and the ones other senders made. */
export function useContactMessages(id: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.contacts.messages(id),
    queryFn: ({ pageParam }) => contactsApi.messages(id, { limit: 50, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
  });
}

/** The contact's payment trail, newest first. The lifetime value rides on every page's `totals`. */
export function useContactPayments(id: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.contacts.payments(id),
    queryFn: ({ pageParam }) => contactsApi.payments(id, { limit: 50, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
  });
}
