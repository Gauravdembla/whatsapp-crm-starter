"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronRight, Download, ListChecks } from "lucide-react";
import { NAV_GROUPS, NAV_TOP, canSee, isActiveHref, type NavGroup, type NavItem } from "@/config/nav";
import { useRole } from "@/features/auth/hooks";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { Brand } from "./brand";
import { NavUser } from "./nav-user";
import { PinnedSegments } from "./pinned-segments";

function useActive() {
  const pathname = usePathname();
  const search = useSearchParams();
  return (item: NavItem) => {
    const [base, query] = item.href.split("?");
    // A scoped link stays active while the page adds its own params (search, sort): match its params as a subset.
    if (query) return pathname === base && [...new URLSearchParams(query)].every(([k, v]) => search.get(k) === v);
    if (item.href === "/contacts") return pathname === "/contacts" && !search.get("lifecycle");
    return isActiveHref(pathname, item);
  };
}

export function AppSidebar() {
  const role = useRole();
  const isActive = useActive();
  const { setOpenMobile, isMobile } = useSidebar();
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };

  const groups = NAV_GROUPS.filter((g) => canSee(role, g.roles)).map((g) => ({ ...g, items: g.items.filter((i) => canSee(role, i.roles)) })).filter((g) => g.items.length);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" tooltip="Overview">
              <Link href="/" onClick={close}>
                <Brand compact />
                <span className="grid leading-tight group-data-[collapsible=icon]:hidden">
                  <span className="text-sm font-semibold">WhatsApp Campaign CRM</span>
                  <span className="text-[11px] text-muted-foreground">Admin dashboard</span>
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {NAV_TOP.map((item) => (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton asChild isActive={isActive(item)} tooltip={item.title}>
                    <Link href={item.href} onClick={close}>
                      <item.icon />
                      <span>{item.title}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Workspace</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {groups.map((group) => (
                <NavGroupItem key={group.title} group={group} isActive={isActive} onNavigate={close} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <PinnedSegments onNavigate={close} />
        <SidebarGroup className="mt-auto">
          <SidebarGroupLabel>System</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={isActive({ title: "Jobs", href: "/jobs", icon: ListChecks })} tooltip="Jobs">
                  <Link href="/jobs" onClick={close}>
                    <ListChecks />
                    <span>Jobs</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={isActive({ title: "Exports", href: "/exports", icon: Download })} tooltip="Exports">
                  <Link href="/exports" onClick={close}>
                    <Download />
                    <span>Exports</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <NavUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function NavGroupItem({ group, isActive, onNavigate }: { group: NavGroup; isActive: (i: NavItem) => boolean; onNavigate: () => void }) {
  const { state } = useSidebar();
  const anyActive = group.items.some(isActive);
  const single = group.items.length === 1 ? group.items[0] : undefined;

  if (single) {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton asChild isActive={isActive(single)} tooltip={group.title}>
          <Link href={single.href} onClick={onNavigate}>
            <group.icon />
            <span>{group.title}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  }

  if (state === "collapsed") {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton asChild isActive={anyActive} tooltip={group.title}>
          <Link href={group.items[0]?.href ?? "/"} onClick={onNavigate}>
            <group.icon />
            <span>{group.title}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  }

  return (
    <Collapsible asChild defaultOpen={anyActive} className="group/collapsible">
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton tooltip={group.title} isActive={anyActive}>
            <group.icon />
            <span>{group.title}</span>
            <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {group.items.map((item) => (
              <SidebarMenuSubItem key={item.href}>
                <SidebarMenuSubButton asChild isActive={isActive(item)}>
                  <Link href={item.href} onClick={onNavigate} title={item.description}>
                    <span>{item.title}</span>
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}
