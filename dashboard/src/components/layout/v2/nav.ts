import {
  Activity, BarChart3, BookOpen, FileText, GraduationCap, LayoutDashboard, Library, ListChecks, Receipt, Settings, Sparkles, Users,
} from "lucide-react";
import { t } from "@/i18n";
import type { Area } from "@/lib/access";
import type { FeatureKey } from "@/lib/features";
import type { FlagName } from "@/lib/flags";
import { usePermissions } from "@/lib/permissions";
import { useGetOverviewQuery, type OverviewData } from "@/services/reportsApi";

/** The current Sidebar's items (components/layout/Sidebar.tsx, unchanged), in its order, with the same area and
 *  flag per item; the redesigned side nav filters them the same way. */
export const NAV_ITEMS: { to: string; icon: typeof LayoutDashboard; label: () => string; area: Area; flag?: FlagName; feature?: FeatureKey; untilOn?: boolean }[] = [
  { to: "/", icon: LayoutDashboard, label: () => t("sidebar.overview"), area: "overview" },
  { to: "/courses", icon: BookOpen, label: () => t("sidebar.courses"), area: "courses" },
  { to: "/library", icon: Library, label: () => t("sidebar.contentLibrary"), area: "library" },
  { to: "/question-bank", icon: ListChecks, label: () => t("sidebar.questionBank"), area: "questionBank" },
  { to: "/exams", icon: FileText, label: () => t("sidebar.examsQuizzes"), area: "exams", feature: "exams" },
  { to: "/students", icon: GraduationCap, label: () => t("sidebar.students"), area: "students" },
  { to: "/orders", icon: Receipt, label: () => t("sidebar.ordersSales"), area: "orders", feature: "online_sales" },
  { to: "/staff", icon: Users, label: () => t("sidebar.staffPermissions"), area: "staff" },
  { to: "/reports", icon: BarChart3, label: () => t("sidebar.reports"), area: "reports" },
  { to: "/behavior", icon: Activity, label: () => t("sidebar.behaviorTracking"), area: "behavior", flag: "behavior_tracking", feature: "student_tracking" },
  { to: "/speaking", icon: Sparkles, label: () => t("sidebar.aiSpeaking"), area: "speaking", feature: "ai_speaking", untilOn: true },
  { to: "/settings", icon: Settings, label: () => t("sidebar.settings"), area: "settings" },
];

export const NAV_COLLAPSED_KEY = "staffNavCollapsed";

export function savedCollapsed(): boolean {
  try { return localStorage.getItem(NAV_COLLAPSED_KEY) === "1"; } catch { return false; }
}

/**
 * The side nav's badges, from counts the staff overview already returns (docs/design/redesign.md §3.2: "nav badges
 * use the same counts"). The server includes each count only for a role that may see it, so a missing key means
 * no badge.
 */
export function navBadges(attention: OverviewData["attention"] | undefined): Partial<Record<string, number>> {
  if (!attention) return {};
  const out: Partial<Record<string, number>> = {};
  const put = (to: string, n: number | undefined) => { if (n && n > 0) out[to] = n; };
  put("/students", attention.pending_students?.count);
  // what staff must act on: proofs to review, the same number as the Orders page's "Proofs to review" tab
  // (backend payments/queries.py `to_review`); not every pending order, most of which wait for the student
  put("/orders", attention.pending_orders?.with_proof);
  put("/exams", attention.pending_grading?.count);
  return out;
}

/** The overview call is the staff home's own (same endpoint, same polling, shared through the cache), made only
 *  for a staff member with the overview area. */
export function useNavBadges(): Partial<Record<string, number>> {
  const { canArea } = usePermissions();
  const allowed = canArea("overview");
  const { data } = useGetOverviewQuery(undefined, { skip: !allowed, pollingInterval: 120_000 });
  return allowed ? navBadges(data?.attention) : {};
}
