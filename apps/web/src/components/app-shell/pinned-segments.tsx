"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Filter } from "lucide-react";
import { savedFilterHref, savedFilters } from "@/features/segments/store";
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";

/** Saved contact filters the user pinned (localStorage); renders nothing when there are none. */
export function PinnedSegments({ onNavigate }: { onNavigate: () => void }) {
  const pinned = savedFilters.use().filter((s) => s.pinned);
  const pathname = usePathname();
  const active = useSearchParams().get("segment");
  if (!pinned.length) return null;
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Segments</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {pinned.map((s) => (
            <SidebarMenuItem key={s.id}>
              <SidebarMenuButton asChild isActive={pathname === "/contacts" && active === s.id} tooltip={s.name}>
                <Link href={savedFilterHref(s)} onClick={onNavigate}>
                  <Filter />
                  <span className="truncate">{s.name}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
