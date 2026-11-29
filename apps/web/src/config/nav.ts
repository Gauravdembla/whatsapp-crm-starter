import type { UserRole } from "@aoe/shared";
import {
  Activity,
  Wand2,
  Ban,
  BarChart3,
  Cable,
  Cloud,
  Contact,
  Download,
  FileText,
  Filter,
  GraduationCap,
  History,
  KeyRound,
  LayoutDashboard,
  Layers,
  ListChecks,
  Megaphone,
  MessageSquare,
  Puzzle,
  Radio,
  Settings2,
  Sheet,
  SlidersHorizontal,
  Sparkles,
  Tags,
  Upload,
  UserCircle,
  Users,
  UsersRound,
  Video,
  Webhook,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Roles that may see this item; undefined means everyone. */
  roles?: readonly UserRole[];
  /** One-line hint shown on hover in the sidebar. */
  description?: string;
  /** Match nested routes as active (default true). Set false for index items whose siblings share a prefix. */
  matchPrefix?: boolean;
}

export interface NavGroup {
  title: string;
  icon: LucideIcon;
  items: NavItem[];
  roles?: readonly UserRole[];
}

const ADMIN = ["admin"] as const;
const STAFF = ["admin", "manager"] as const;

export const NAV_TOP: NavItem[] = [{ title: "Overview", href: "/", icon: LayoutDashboard, matchPrefix: false }];

export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Contacts",
    icon: Contact,
    items: [
      { title: "All contacts", href: "/contacts", icon: Users, matchPrefix: false },
      { title: "Leads", href: "/contacts?lifecycle=lead", icon: Users, matchPrefix: false },
      { title: "Customers", href: "/contacts?lifecycle=customer", icon: Users, matchPrefix: false },
      { title: "Webinar leads", href: "/contacts?lifecycle=webinar_lead", icon: Users, matchPrefix: false },
      { title: "Segments", href: "/contacts/segments", icon: Filter },
      { title: "Replies", href: "/contacts/replies", icon: MessageSquare },
      { title: "Suppression", href: "/contacts/suppression", icon: Ban },
      { title: "Imports", href: "/contacts/import", icon: Upload },
      { title: "Data Import", href: "/data-import", icon: Sheet, roles: STAFF, description: "Leads from your Google Sheets, one tab at a time" },
      { title: "Data Cleaner", href: "/data-cleaner", icon: Sparkles, roles: STAFF, description: "Paste a raw list; get it cleaned the way the sheet did" },
    ],
  },
  {
    title: "Campaigns",
    icon: Megaphone,
    items: [
      { title: "Campaigns", href: "/campaigns", icon: Megaphone },
      { title: "Batches", href: "/batches", icon: Layers },
      { title: "Plan a run", href: "/campaigns/planner", icon: Wand2, roles: STAFF, description: "Suggested data sets and WABA numbers for the next webinar; accept, change or reject" },
      { title: "Reports", href: "/campaigns/reports", icon: BarChart3 },
      { title: "Data usage", href: "/campaigns/data-usage", icon: Layers, description: "How many people each data set gave, per run and per day" },
      { title: "Sender usage", href: "/campaigns/senders", icon: Radio, description: "Which number ran which campaign, and how long it has rested" },
      { title: "Sender log", href: "/campaigns/sender-log", icon: Radio, description: "WABA numbers per batch each day, with their quality rating at the time" },
      { title: "WABA numbers", href: "/campaigns/waba-numbers", icon: Radio, roles: STAFF, description: "Every sending number, its BM, and live quality, status and BM limit from Meta" },
      { title: "Templates", href: "/templates", icon: FileText },
    ],
  },
  {
    title: "Connections",
    icon: Cable,
    items: [
      { title: "Wa Team", href: "/connections?provider=wateam", icon: Cable, roles: STAFF, description: "Add Wa.Team numbers here" },
      { title: "Wa Cloud", href: "/connections?provider=meta_cloud", icon: Cloud, roles: STAFF, description: "Add Wa Cloud numbers here" },
      { title: "Meta apps", href: "/connections/meta-apps", icon: Puzzle, roles: ADMIN, description: "Meta developer apps that receive WhatsApp webhooks" },
    ],
    roles: STAFF,
  },
  {
    title: "Webinars",
    icon: Video,
    items: [
      { title: "Current & Future", href: "/webinars", icon: Video, matchPrefix: false },
      { title: "Tag rules", href: "/webinars/tag-rules", icon: Tags, roles: STAFF },
      { title: "Yes-press check", href: "/webinars/yes-check", icon: Tags, description: "Who pressed Yes, I'll attend but is missing from the scheduler sheet" },
      { title: "Attendance", href: "/webinars/attendance", icon: Video, roles: STAFF, description: "Zoom attendance per webinar, data set and ad campaign, imported after each webinar" },
    ],
  },
  {
    title: "Automation",
    icon: Webhook,
    items: [
      { title: "Webhooks", href: "/automation/webhooks", icon: Webhook, roles: STAFF },
      { title: "API keys", href: "/automation/api-keys", icon: KeyRound, roles: ADMIN },
      { title: "Event log", href: "/automation/events", icon: Activity, roles: STAFF },
    ],
    roles: STAFF,
  },
  {
    title: "Settings",
    icon: Settings2,
    items: [
      { title: "Team", href: "/settings/team", icon: UsersRound, roles: STAFF },
      { title: "Custom fields", href: "/settings/custom-fields", icon: SlidersHorizontal, roles: STAFF },
      { title: "Tags", href: "/settings/tags", icon: Tags, roles: STAFF },
      { title: "Courses", href: "/settings/courses", icon: GraduationCap, roles: STAFF },
      { title: "Integrations", href: "/settings/integrations", icon: Puzzle, roles: ADMIN },
      { title: "Profile", href: "/settings/profile", icon: UserCircle },
      { title: "Audit log", href: "/settings/audit-log", icon: History, roles: ADMIN },
    ],
  },
];

/** Destinations that are not in the sidebar but should be reachable from the command palette. */
export const NAV_EXTRA: NavItem[] = [
  { title: "Jobs", href: "/jobs", icon: ListChecks },
  { title: "Exports", href: "/exports", icon: Download },
];

export function canSee(role: UserRole | undefined, roles?: readonly UserRole[]) {
  if (!roles) return true;
  return role !== undefined && roles.includes(role);
}

export function isActiveHref(pathname: string, item: NavItem) {
  const base = item.href.split("?")[0] ?? item.href;
  if (item.matchPrefix === false) return pathname === base;
  return pathname === base || pathname.startsWith(`${base}/`);
}
