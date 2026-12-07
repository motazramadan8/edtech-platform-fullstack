/**
 * The redesigned permission grid (wave 4 G5): the same rules as the current PermissionMatrix through the shared
 * usePermissionMatrix (filter, inherited boxes locked, read-only, select all / clear per section and per row), drawn
 * with the staff kit. Each checkbox keeps the current accessible name ("<resource>: <permission>").
 */
import { Fragment } from "react";
import { ChevronDown, ChevronRight, Lock } from "lucide-react";
import { SearchInput } from "@/components/kit/ui";
import { btnClass, FOCUS } from "@/components/kit/styles";
import { ACTIONS, usePermissionMatrix, type PermissionMatrixProps } from "@/components/staff/usePermissionMatrix";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { CatalogPermission } from "@/services/staffApi";

const ACTION_KEY = { view: "staffV2.actView", add: "staffV2.actAdd", change: "staffV2.actChange", delete: "staffV2.actDelete" } as const;
const BOX = "size-4 accent-ui-primary disabled:cursor-default";

export function PermissionGrid(props: PermissionMatrixProps) {
  const { readOnly, inheritedLabel = t("staffV2.viaRole") } = props;
  const { query, setQuery, collapsed, toggleCollapsed, filtered, has, editable, set, toggle, allOn, inherited } = usePermissionMatrix(props);

  const cell = (p: CatalogPermission | undefined, label: string) => {
    if (!p) return <td className="px-3 py-2" />;
    const locked = inherited.has(p.code);
    return (
      <td className="px-3 py-2 text-center">
        <label title={locked ? `${p.name} (${inheritedLabel})` : p.name}
          className={cn("inline-flex items-center gap-1", editable(p.code) ? "cursor-pointer" : "cursor-default")}>
          <input type="checkbox" className={BOX} checked={has(p.code)} disabled={!editable(p.code)} onChange={() => toggle(p)}
            aria-label={`${label}: ${p.name}`} />
          {locked && <Lock size={11} aria-hidden="true" className="text-ui-ink-muted" />}
        </label>
      </td>
    );
  };

  return (
    <div data-permission-grid className="flex flex-col gap-3">
      <SearchInput label={t("permissionMatrix.filterPermissions")} placeholder={t("permissionMatrix.filterPermissionsEGCourses")}
        value={query} onChange={(e) => setQuery(e.target.value)}
        // Escape in a non-empty filter clears it and stays in the dialog (the editor would otherwise close and lose its form)
        onKeyDown={(e) => { if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); } }} />
      {filtered.length === 0 && <p className="m-0 p-3 text-[13px] text-ui-ink-muted">{t("staffV2.noPermissionMatch", { query })}</p>}
      {filtered.map((app) => {
        const appCodes = app.models.flatMap((m) => m.permissions.map((p) => p.code));
        const isCollapsed = collapsed.has(app.app) && !query;
        const count = appCodes.filter(has).length;
        return (
          <section key={app.app} className="overflow-hidden rounded-xl border border-ui-line">
            <div className="flex flex-wrap items-center gap-2 bg-ui-sunken px-3 py-2">
              <button type="button" onClick={() => toggleCollapsed(app.app)} aria-expanded={!isCollapsed}
                className={cn("inline-flex items-center gap-1.5 rounded-md text-[13.5px] font-semibold text-ui-ink", FOCUS)}>
                {isCollapsed ? <ChevronRight size={15} aria-hidden="true" className="flip-rtl" /> : <ChevronDown size={15} aria-hidden="true" />}
                {app.label}
              </button>
              <span className="text-xs tabular-nums text-ui-ink-muted">{count}/{appCodes.length}</span>
              {!readOnly && (
                <button type="button" className={cn(btnClass("quiet", "sm"), "ms-auto")} onClick={() => set(appCodes, !allOn(appCodes))}>
                  {allOn(appCodes) ? t("staffV2.clearSection") : t("staffV2.selectAll")}
                </button>
              )}
            </div>
            {!isCollapsed && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[13px] text-ui-ink">
                  <thead>
                    <tr className="text-xs text-ui-ink-muted">
                      <th scope="col" className="px-3 py-2 text-start font-semibold">{t("permissionMatrix.resource")}</th>
                      {ACTIONS.map((a) => <th key={a} scope="col" className="px-3 py-2 text-center font-semibold">{t(ACTION_KEY[a])}</th>)}
                      <th scope="col" className="px-3 py-2 text-start font-semibold">{t("permissionMatrix.special")}</th>
                      {!readOnly && <th scope="col" className="px-3 py-2"><span className="sr-only">{t("staffV2.rowToggle")}</span></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {app.models.map((m) => {
                      const by = (a: string) => m.permissions.find((p) => p.action === a);
                      const custom = m.permissions.filter((p) => p.action === "custom");
                      const rowCodes = m.permissions.map((p) => p.code);
                      return (
                        <tr key={m.model} className="border-t border-ui-line">
                          <td className="px-3 py-2">
                            <bdi>{m.label}</bdi><span dir="ltr" className="ms-1.5 text-xs text-ui-ink-muted">{m.label_en}</span>
                          </td>
                          {ACTIONS.map((a) => <Fragment key={a}>{cell(by(a), m.label)}</Fragment>)}
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1.5">
                              {custom.map((p) => {
                                const locked = inherited.has(p.code);
                                return (
                                  <label key={p.code} title={locked ? inheritedLabel : p.code}
                                    className={cn("inline-flex items-center gap-1.5 rounded-full border border-ui-line px-2.5 py-0.5 text-xs",
                                      has(p.code) ? "bg-ui-tint-primary text-ui-ink" : "text-ui-ink-muted",
                                      editable(p.code) ? "cursor-pointer" : "cursor-default")}>
                                    <input type="checkbox" className={BOX} checked={has(p.code)} disabled={!editable(p.code)} onChange={() => toggle(p)} />
                                    {p.name}{locked && <Lock size={10} aria-hidden="true" />}
                                  </label>
                                );
                              })}
                            </div>
                          </td>
                          {!readOnly && (
                            <td className="px-3 py-2 text-end">
                              <button type="button" className={btnClass("quiet", "sm")} onClick={() => set(rowCodes, !allOn(rowCodes))}>
                                {allOn(rowCodes) ? t("staffV2.none") : t("staffV2.all")}
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
