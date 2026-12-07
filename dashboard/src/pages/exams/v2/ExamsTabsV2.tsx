/**
 * The exams section's two tabs in the redesigned screens (staff_ui_v2): grading and exam management, each only for
 * a staff member with its area, and drawn only when both are allowed, exactly as the current ExamsTabs.
 */
import { NavLink } from "react-router-dom";
import { ClipboardCheck, Settings2 } from "lucide-react";
import { t } from "@/i18n";
import { usePermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/kit/styles";

export function ExamsTabsV2() {
  const { canArea } = usePermissions();
  const tabs = [
    canArea("examReview") && { to: "/exams/review", label: t("examReview.tabReview"), icon: ClipboardCheck },
    canArea("examManage") && { to: "/exams/manage", label: t("examReview.tabManage"), icon: Settings2 },
  ].filter(Boolean) as { to: string; label: string; icon: typeof ClipboardCheck }[];
  if (tabs.length < 2) return null;
  return (
    <nav aria-label={t("examsV2.sections")} className="inline-flex max-w-full gap-1 self-start overflow-x-auto rounded-xl bg-ui-sunken p-1 text-[13.5px]">
      {tabs.map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} end
          className={({ isActive }) => cn("inline-flex shrink-0 items-center gap-2 rounded-[9px] px-3.5 py-2 no-underline", FOCUS,
            isActive ? "bg-ui-card font-semibold text-ui-ink shadow-sm" : "text-ui-ink-muted hover:text-ui-ink")}>
          <Icon size={15} aria-hidden="true" /> {label}
        </NavLink>
      ))}
    </nav>
  );
}
