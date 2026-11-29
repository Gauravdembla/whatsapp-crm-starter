"use client";

import { Fragment } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_EXTRA, NAV_GROUPS, NAV_TOP } from "@/config/nav";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

const TITLES: Record<string, string> = Object.fromEntries([
  ...NAV_TOP.map((i) => [i.href, i.title]),
  // Only query-less hrefs name a path. Several sidebar items are filtered views of
  // the same route (`/contacts?lifecycle=…`); taking their titles would let the last
  // one win and label every /contacts crumb "Webinar leads".
  ...NAV_GROUPS.flatMap((g) => g.items.filter((i) => !i.href.includes("?")).map((i) => [i.href, i.title])),
  ...NAV_EXTRA.map((i) => [i.href, i.title]),
  ["/contacts", "Contacts"],
  ["/webinars", "Webinars"],
  ["/contacts/import", "Imports"],
  ["/campaigns/new", "New campaign"],
  ["/campaigns/reports", "Reports"],
  // Both sidebar children point at /connections with a ?provider=, so name the page itself here.
  ["/connections", "Connections"],
  ["/settings", "Settings"],
  ["/automation", "Automation"],
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function titleFor(path: string, segment: string) {
  if (TITLES[path]) return TITLES[path];
  if (UUID.test(segment)) return segment.slice(0, 8);
  return segment.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function Breadcrumbs() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const crumbs = segments.map((seg, i) => {
    const path = `/${segments.slice(0, i + 1).join("/")}`;
    return { path, title: titleFor(path, seg), last: i === segments.length - 1 };
  });

  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem>
          {crumbs.length ? <BreadcrumbLink asChild><Link href="/">Overview</Link></BreadcrumbLink> : <BreadcrumbPage>Overview</BreadcrumbPage>}
        </BreadcrumbItem>
        {crumbs.map((c) => (
          // Intermediate crumbs collapse below `sm`; their separators have to collapse
          // with them, or narrow layouts render a stray chevron with nothing between.
          <Fragment key={c.path}>
            <BreadcrumbSeparator className={c.last ? undefined : "hidden sm:block"} />
            <BreadcrumbItem className={c.last ? undefined : "hidden sm:inline-flex"}>
              {c.last ? <BreadcrumbPage>{c.title}</BreadcrumbPage> : <BreadcrumbLink asChild><Link href={c.path}>{c.title}</Link></BreadcrumbLink>}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
