/**
 * The redesigned staff side nav (docs/design/redesign.md §3.2, plan PR 15), drawn by the v2 shell only.
 * Light by default, dark by the staff member's choice (the redesign tokens, `.staff-v2`). It can collapse to icons,
 * remembered per browser.
 *
 * The same items, areas and flag as the current Sidebar (components/layout/Sidebar.tsx, unchanged): an item shows
 * only with its area (`canArea`) and, for activity monitoring, only with `behavior_tracking` on. Sign-out is the
 * current one (logout, then endSession). Badges come only from the overview's existing counts (navBadges.ts).
 */
import { useState } from "react";
import { NavLink } from "react-router-dom";
import { ChevronsLeft, ChevronsRight, Languages, LogOut, Moon, Sun } from "lucide-react";
import { BRAND } from "@client/brand";
import iconmark from "virtual:brand-iconmark";
import { FOCUS } from "@/components/kit/styles";
import { currentLanguage, switchLanguage, t } from "@/i18n";
import { isFlagOn } from "@/lib/flags";
import { roleLabel } from "@/lib/roles";
import { usePermissions } from "@/lib/permissions";
import { endSession } from "@/lib/session";
import { useStaffTheme } from "@/lib/uiVersion";
import { cn } from "@/lib/utils";
import { logout } from "@/services/authSlice";
import { useClientConfigQuery } from "@/services/configApi";
import { SupportedByKhatwa } from "@/components/layout/SupportedByKhatwa";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { useFeatureOff } from "@/lib/features";
import { NAV_COLLAPSED_KEY, NAV_ITEMS, savedCollapsed, useNavBadges } from "./nav";

export function StaffSideNav() {
  const dispatch = useAppDispatch();
  const { canArea, me } = usePermissions();
  const { data: clientConfig } = useClientConfigQuery();
  const { user, refreshToken } = useAppSelector((s) => s.auth);
  const { theme, toggleTheme } = useStaffTheme();
  const badges = useNavBadges();
  const [collapsed, setCollapsed] = useState(savedCollapsed);

  function toggleCollapsed() {
    setCollapsed((c) => {
      try { localStorage.setItem(NAV_COLLAPSED_KEY, c ? "0" : "1"); } catch { /* storage unavailable: this visit only */ }
      return !c;
    });
  }

  async function handleLogout() {
    dispatch(logout());
    // Revokes the token and reloads into /login so no cached data/permissions of this user survive.
    await endSession(refreshToken);
  }

  const isOff = useFeatureOff();
  const items = NAV_ITEMS.filter((item) => canArea(item.area) && (!item.flag || isFlagOn(clientConfig?.flags, item.flag))
    && !isOff(item.feature, item.untilOn));
  const dark = theme === "dark";
  const nextLang = currentLanguage() === "ar" ? "en" : "ar";
  // the signed-in user: the auth slice only holds the phone right after a login, so after a reload the profile
  // (staff/me) names them; until it arrives the role line stays empty instead of showing a placeholder "Staff"
  const who = user?.phone_number ?? me?.full_name ?? t("sidebar.staff");
  const role = !me ? "" : me.is_superuser ? t("sidebar.superuserV2") : me.roles.map(roleLabel).join(t("common.listSeparator")) || t("sidebar.staff");
  const footBtn = cn("flex h-10 w-full items-center gap-3 rounded-xl px-3 text-[13.5px] text-ui-ink-soft hover:bg-ui-sunken", FOCUS,
    collapsed && "justify-center px-0");

  return (
    <aside data-testid="staff-side-nav" data-collapsed={collapsed || undefined}
      className={cn("flex h-full shrink-0 flex-col border-e border-ui-line bg-ui-card text-ui-ink transition-[width]",
        collapsed ? "w-[76px]" : "w-[248px]")}>
      {/* brand */}
      <div className={cn("flex items-center gap-3 border-b border-ui-line px-4 py-5", collapsed && "justify-center px-0")}>
        {/* the client's own icon mark (brand.assets.iconmark, via the brand plugin), never a fixed symbol */}
        <img src={iconmark} alt="" data-brand-mark className="size-10 shrink-0 rounded-xl object-contain" />
        {!collapsed && (
          <div className="min-w-0">
            <div className="truncate font-ui-display text-sm font-bold leading-tight">{BRAND.name.primary} {BRAND.name.accent}</div>
            <div className="mt-0.5 text-xs text-ui-ink-muted">{t("sidebar.adminDashboard")}</div>
          </div>
        )}
      </div>

      {/* navigation */}
      <nav aria-label={t("sidebar.navigation")} className="flex-1 overflow-y-auto px-3 py-4">
        {!collapsed && <div className="px-3 pb-2 text-[11px] font-semibold text-ui-ink-muted">{t("sidebar.navigation")}</div>}
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {items.map(({ to, icon: Icon, label }) => {
            const badge = badges[to];
            const text = label();
            const waiting = badge === undefined ? ""
              : t(to === "/orders" ? "staffShell.ordersWaiting" : "staffShell.waiting", { count: badge });
            return (
              <li key={to}>
                <NavLink to={to} end={to === "/"} title={collapsed ? text : undefined}
                  aria-label={collapsed ? (badge ? `${text} (${waiting})` : text) : undefined}
                  className={({ isActive }) => cn(
                    "relative flex h-11 items-center gap-3 rounded-xl px-3 text-[14px] no-underline", FOCUS,
                    collapsed && "justify-center px-0",
                    isActive ? "bg-ui-tint-primary font-semibold text-ui-primary-ink" : "text-ui-ink-soft hover:bg-ui-sunken hover:text-ui-ink")}>
                  <Icon size={18} className="shrink-0" aria-hidden="true" />
                  {!collapsed && <span className="min-w-0 flex-1 truncate">{text}</span>}
                  {badge !== undefined && (
                    <span data-badge={to} title={waiting} aria-label={collapsed ? undefined : waiting}
                      className={cn("rounded-full bg-ui-accent px-1.5 text-[11px] font-bold leading-5 tabular-nums text-ui-on-accent",
                        collapsed && "absolute -top-0.5 end-1.5 min-w-5 text-center")}>
                      {badge > 99 ? "99+" : badge}
                    </span>
                  )}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* the staff member, theme, language, sign out, collapse */}
      <div className="flex flex-col gap-1 border-t border-ui-line px-3 py-3">
        <div className={cn("mb-1 flex items-center gap-2.5 rounded-xl bg-ui-sunken px-2.5 py-2", collapsed && "justify-center px-0")}>
          <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-ui-primary text-xs font-bold text-ui-on-primary">
            {who.trim().charAt(0).toUpperCase() || "S"}
          </span>
          {!collapsed && (
            <div className="min-w-0">
              <div dir="auto" className="truncate text-start text-[13px] font-semibold">{who}</div>
              <div className="truncate text-[11px] text-ui-ink-muted">{role}</div>
            </div>
          )}
        </div>
        <button type="button" onClick={toggleTheme} aria-pressed={dark} title={collapsed ? t("staffShell.darkMode") : undefined}
          aria-label={collapsed ? t("staffShell.darkMode") : undefined} className={footBtn}>
          {dark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
          {!collapsed && <span>{t("staffShell.darkMode")}</span>}
        </button>
        <button type="button" onClick={switchLanguage} title={t("common.switchLanguage")} aria-label={t("common.switchLanguage")} className={footBtn}>
          <Languages size={17} aria-hidden="true" />
          {!collapsed && <span lang={nextLang}>{nextLang === "ar" ? "العربية" : "English"}</span>}
        </button>
        <button type="button" onClick={handleLogout} title={collapsed ? t("sidebar.signOut") : undefined}
          aria-label={collapsed ? t("sidebar.signOut") : undefined} className={cn(footBtn, "hover:bg-ui-bad-bg hover:text-ui-bad")}>
          <LogOut size={17} className="flip-rtl" aria-hidden="true" />
          {!collapsed && <span>{t("sidebar.signOut")}</span>}
        </button>
        <button type="button" onClick={toggleCollapsed} aria-expanded={!collapsed}
          aria-label={collapsed ? t("staffShell.expand") : t("staffShell.collapse")} title={collapsed ? t("staffShell.expand") : t("staffShell.collapse")}
          className={footBtn}>
          {/* toward the nav's own edge to collapse, away from it to expand (mirrored in RTL) */}
          {collapsed ? <ChevronsRight size={17} className="flip-rtl" aria-hidden="true" /> : <ChevronsLeft size={17} className="flip-rtl" aria-hidden="true" />}
          {!collapsed && <span>{t("staffShell.collapse")}</span>}
        </button>
        {/* the board's last line of the nav: "بدعم من khatwa" (hidden when collapsed to icons, and by the signed switch) */}
        {!collapsed && <SupportedByKhatwa className="px-3 pt-1.5 text-ui-ink-muted" markClassName="text-ui-ink" />}
      </div>
    </aside>
  );
}
