"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CONTACT_LIFECYCLES } from "@aoe/shared";
import { AlertTriangle, Filter, Plus, RotateCcw, Search, Upload, Users, X } from "lucide-react";
import type { ContactLifecycle } from "@/lib/api/dto";
import { useDebounced } from "@/hooks/use-debounced";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { FilterBuilder } from "@/components/filter-builder";
import { formatCount } from "@/components/stat-tile";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BulkActionBar, type BulkScope } from "@/features/bulk/components/bulk-action-bar";
import { JobProgress } from "@/features/bulk/components/job-progress";
import { useTrackedBulkJob } from "@/features/bulk/hooks";
import { useColumnPrefs } from "../column-prefs";
import { MATCH_ALL, composeFilter, countConditions, emptyFilter, groupChildren } from "../filter-dsl";
import { useContactCount, useContactsQuery, useLifecycleCounts } from "../hooks";
import { useFieldCatalogue, useTags } from "../reference";
import { useContactsUrlState, useUnreadableFilterLink, type LifecycleTab } from "../url-state";
import { ColumnPicker } from "./column-picker";
import { buildContactColumns, fieldsFor } from "./contact-columns";
import { ContactsTable, emptySelection, type SelectionState } from "./contacts-table";
import { CountBadge } from "./count-badge";
import { LIFECYCLE_LABEL } from "./lifecycle-badge";
import { LeadSourceFilter } from "./lead-source-filter";
import { QuickFilters } from "./quick-filters";
import { QuickAddContactDialog } from "./quick-add-contact-dialog";
import { SavedFiltersMenu } from "./saved-filters-menu";
import { SortMenu } from "./sort-menu";

export function ContactsPage() {
  const router = useRouter();
  const [url, setUrl] = useContactsUrlState();
  const unreadableFilter = useUnreadableFilterLink();
  const fieldCatalogue = useFieldCatalogue();
  const { catalogue, customFields } = fieldCatalogue;
  const tags = useTags();
  const cols = useColumnPrefs(customFields);
  const canImport = useHasRole(["admin", "manager"]);
  const [filterOpen, setFilterOpen] = useState(() => countConditions(url.f) > 0);
  const [addOpen, setAddOpen] = useState(false);
  const [selection, setSelection] = useState<SelectionState>(emptySelection);

  const debouncedQ = useDebounced(url.q, 300);
  const debouncedF = useDebounced(url.f, 400);
  const debouncedLs = useDebounced(url.ls, 300);
  const leadSources = useMemo(() => debouncedLs.filter((v): v is string => typeof v === "string"), [debouncedLs]);
  const where = useMemo(() => composeFilter({ lifecycle: url.lifecycle, search: debouncedQ, leadSources, where: debouncedF }), [url.lifecycle, debouncedQ, leadSources, debouncedF]);
  const builderWhere = useMemo(() => composeFilter({ lifecycle: url.lifecycle, leadSources, where: debouncedF }), [url.lifecycle, leadSources, debouncedF]);
  const conditions = countConditions(url.f);

  const fields = useMemo(() => fieldsFor(cols.visible), [cols.visible]);
  const q = useContactsQuery({ where, sort: url.sort, fields });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const first = q.data?.pages[0]?.pageInfo;
  const hasMore = q.data?.pages.at(-1)?.pageInfo.hasMore ?? false;
  const liveCount = useContactCount(builderWhere, filterOpen && conditions > 0);
  const lifecycleCounts = useLifecycleCounts();
  const tracked = useTrackedBulkJob();

  const whereKey = JSON.stringify(where ?? null) + url.sort;
  useEffect(() => setSelection(emptySelection()), [whereKey]);

  const columns = useMemo(() => buildContactColumns(cols.visible, cols.all, customFields), [cols.visible, cols.all, customFields]);
  const tagOptions = useMemo(() => (tags.data ?? []).map((t) => ({ value: t.name, label: t.name, color: t.color })), [tags.data]);
  const loadMore = useCallback(() => void q.fetchNextPage(), [q]);

  const scope = useMemo<BulkScope | null>(() => {
    if (selection.mode === "all") {
      return { target: { where: where ?? MATCH_ALL }, count: first?.count ?? null, countIsExact: first?.countIsExact ?? false, excludedCount: selection.excluded.size };
    }
    if (!selection.ids.size) return null;
    return { target: { ids: [...selection.ids] }, count: selection.ids.size, countIsExact: true, excludedCount: 0 };
  }, [selection, where, first]);

  const tabCount = (tab: LifecycleTab) => {
    const d = lifecycleCounts.data;
    if (!d) return null;
    return tab === "all" ? formatCount(d.total, !d.totalIsExact) : formatCount(d.byLifecycle[tab].count, !d.byLifecycle[tab].isExact);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Contacts"
        meta={<CountBadge count={first?.count} isExact={first?.countIsExact ?? false} isFetching={q.isFetching && !q.isFetchingNextPage} />}
        description="Leads, customers and webinar leads. Filter, select and act in bulk; heavy work runs as jobs."
        actions={
          <>
            {canImport ? (
              <Button variant="outline" size="sm" asChild>
                <Link href="/contacts/import">
                  <Upload className="size-4" /> Import CSV
                </Link>
              </Button>
            ) : null}
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="size-4" /> Add contact
            </Button>
          </>
        }
      />

      <Tabs value={url.lifecycle} onValueChange={(v) => void setUrl({ lifecycle: v as LifecycleTab, segment: null })}>
        <TabsList variant="line" className="w-full justify-start overflow-x-auto">
          {(["all", ...CONTACT_LIFECYCLES] as const).map((tab) => (
            <TabsTrigger key={tab} value={tab} className="gap-1.5">
              {tab === "all" ? "All" : LIFECYCLE_LABEL[tab as ContactLifecycle]}
              <span className="text-xs text-muted-foreground tabular-nums">{tabCount(tab) ?? ""}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {lifecycleCounts.isError ? <ProblemError error={lifecycleCounts.error} compact className="-mt-4" /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={url.q} onChange={(e) => void setUrl({ q: e.target.value, segment: null })} placeholder="Search name, phone or email" className="pl-8" aria-label="Search contacts" />
          {url.q ? (
            <button type="button" aria-label="Clear search" className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => void setUrl({ q: "" })}>
              <X className="size-4" />
            </button>
          ) : null}
        </div>
        <LeadSourceFilter value={url.ls.filter((v): v is string => typeof v === "string")} onChange={(ls) => void setUrl({ ls: ls.length ? ls : null, segment: null })} />
        <Button variant={conditions ? "secondary" : "outline"} size="sm" onClick={() => setFilterOpen((o) => !o)} aria-expanded={filterOpen}>
          <Filter className="size-4" /> Filter{conditions ? ` (${conditions})` : ""}
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <SavedFiltersMenu current={url.f} lifecycle={url.lifecycle === "all" ? null : url.lifecycle} hasConditions={conditions > 0} activeId={url.segment} />
          <SortMenu value={url.sort} onChange={(sort) => void setUrl({ sort })} />
          <ColumnPicker all={cols.all} visible={cols.visible} onToggle={cols.toggle} onReset={cols.reset} isCustom={cols.isCustom} />
        </div>
      </div>

      {unreadableFilter ? (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" aria-hidden />
          <AlertTitle>This link&apos;s filter couldn&apos;t be read — showing contacts without it</AlertTitle>
          <AlertDescription>
            <div>The link may have been cut short when it was copied or shared. Check the list before doing anything to &ldquo;all matching&rdquo; contacts, or ask for the link again.</div>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => void setUrl({ f: null, segment: null })}>
              Remove the broken filter from the link
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <QuickFilters value={url.f} onChange={(f) => void setUrl({ f, segment: null })} />

      {filterOpen && tags.isError ? <ProblemError error={tags.error} title="Tags couldn't be loaded, so the Tags condition has nothing to pick" /> : null}
      {filterOpen ? (
        <FilterBuilder
          value={url.f}
          onChange={(f) => void setUrl({ f, segment: null })}
          catalogue={catalogue}
          tagOptions={tagOptions}
          liveCount={conditions ? { count: liveCount.data?.count, isExact: liveCount.data?.countIsExact ?? false, isFetching: liveCount.isFetching, error: liveCount.error } : undefined}
          actions={
            <>
              <Button variant="ghost" size="sm" onClick={() => void setUrl({ f: emptyFilter(), segment: null })} disabled={groupChildren(url.f).length === 0}>
                Clear
              </Button>
              <Button variant="outline" size="sm" onClick={() => setFilterOpen(false)}>
                Hide
              </Button>
            </>
          }
        />
      ) : null}

      {tracked.tracked ? <JobProgress tracked={tracked.tracked} job={tracked.job} error={tracked.error} onDismiss={tracked.clear} /> : null}

      <BulkActionBar
        scope={scope}
        selectedCount={selection.mode === "all" ? (first?.count ?? 0) : selection.ids.size}
        matchingCount={first?.count ?? null}
        matchingIsExact={first?.countIsExact ?? false}
        where={where}
        onSelectAllMatching={() => setSelection({ mode: "all", ids: new Set(), excluded: new Set() })}
        onClear={() => setSelection(emptySelection())}
        onStarted={(job) => {
          tracked.track(job);
          setSelection(emptySelection());
        }}
        columns={cols.all}
        visibleColumns={cols.visible}
      />

      {fieldCatalogue.isError ? <ProblemError error={fieldCatalogue.error} title="Custom fields unavailable" /> : null}
      {q.isError && rows.length > 0 ? <ProblemError error={q.error} title="Couldn't load more contacts" /> : null}

      <ContactsTable
        columns={columns}
        rows={rows}
        isLoading={q.isPending}
        hasMore={hasMore}
        isFetchingMore={q.isFetchingNextPage}
        onLoadMore={loadMore}
        selection={selection}
        onSelectionChange={setSelection}
        onRowClick={(r) => router.push(`/contacts/${r.id}`)}
        emptyState={
          q.isError ? (
            <div className="space-y-3 p-4 text-left whitespace-normal">
              <ProblemError error={q.error} title="Couldn't load contacts" />
              <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
                <RotateCcw className="size-4" aria-hidden /> Try again
              </Button>
            </div>
          ) : where ? (
            <EmptyState
              icon={Filter}
              title="No contacts match"
              description="Loosen the filter or clear the search to see more."
              className="border-0"
              action={
                <Button variant="outline" size="sm" onClick={() => void setUrl({ q: "", ls: null, f: emptyFilter(), segment: null })}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Users}
              title="No contacts yet"
              description="Import a CSV or add contacts one at a time."
              className="border-0"
              action={
                <div className="flex gap-2">
                  {canImport ? (
                    <Button variant="outline" size="sm" asChild>
                      <Link href="/contacts/import">Import CSV</Link>
                    </Button>
                  ) : null}
                  <Button size="sm" onClick={() => setAddOpen(true)}>
                    Add contact
                  </Button>
                </div>
              }
            />
          )
        }
      />

      <QuickAddContactDialog open={addOpen} onOpenChange={setAddOpen} defaultLifecycle={url.lifecycle === "all" ? "lead" : url.lifecycle} />
    </div>
  );
}
