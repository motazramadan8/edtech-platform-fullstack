import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Lock, Search } from "lucide-react";
import type { CatalogApp, CatalogPermission } from "@/services/staffApi";
import { t } from "@/i18n";

const ACTIONS = ["view", "add", "change", "delete"] as const;
const ACTION_LABEL: Record<(typeof ACTIONS)[number], string> = { view: "View", add: "Add", change: "Edit", delete: "Delete" };

interface Props {
  catalog: CatalogApp[];
  value: Set<string>;
  onChange?: (next: Set<string>) => void;
  /** permissions already granted another way (e.g. through roles): shown checked + locked */
  inherited?: Set<string>;
  inheritedLabel?: string;
  readOnly?: boolean;
}

/** Grouped app → resource permission grid (View / Add / Edit / Delete + special permissions). */
export function PermissionMatrix({ catalog, value, onChange, inherited = new Set(), inheritedLabel = "via role", readOnly }: Props) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return catalog;
    return catalog
      .map((a) => ({
        ...a,
        models: a.models.filter((m) =>
          [a.label, m.label, m.label_en, ...m.permissions.map((p) => p.name)].some((s) => s.toLowerCase().includes(q))),
      }))
      .filter((a) => a.models.length);
  }, [catalog, query]);

  const has = (code: string) => value.has(code) || inherited.has(code);
  const editable = (code: string) => !readOnly && !inherited.has(code);

  function set(codes: string[], on: boolean) {
    if (!onChange) return;
    const next = new Set(value);
    codes.filter(editable).forEach((c) => (on ? next.add(c) : next.delete(c)));
    onChange(next);
  }
  const toggle = (p: CatalogPermission) => set([p.code], !value.has(p.code));
  const allOn = (codes: string[]) => codes.length > 0 && codes.every(has);

  const cell = (p: CatalogPermission | undefined, label?: string) => {
    if (!p) return <td style={td} />;
    const locked = inherited.has(p.code);
    return (
      <td style={{ ...td, textAlign: "center" }}>
        <label title={locked ? `${p.name} (${inheritedLabel})` : p.name} style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: editable(p.code) ? "pointer" : "default" }}>
          <input type="checkbox" checked={has(p.code)} disabled={!editable(p.code)} onChange={() => toggle(p)}
            aria-label={label ? `${label}: ${p.name}` : p.name} style={{ accentColor: "#3A8FE0", width: 15, height: 15 }} />
          {locked && <Lock size={10} style={{ color: "var(--text-500)" }} />}
        </label>
      </td>
    );
  };

  return (
    <div>
      <div style={{ position: "relative", marginBottom: 10 }}>
        <Search size={13} style={{ position: "absolute", insetInlineStart: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-500)" }} />
        <input className="ce-input" style={{ paddingInlineStart: 34 }} placeholder={t("permissionMatrix.filterPermissionsEGCourses")}
          value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t("permissionMatrix.filterPermissions")} />
      </div>
      {filtered.length === 0 && <p style={{ fontSize: 12, color: "var(--text-500)", padding: 12 }}>{t("permissionMatrix.noPermissionMatches")}{query}”.</p>}
      <div style={{ display: "grid", gap: 10 }}>
        {filtered.map((app) => {
          const appCodes = app.models.flatMap((m) => m.permissions.map((p) => p.code));
          const isCollapsed = collapsed.has(app.app) && !query;
          const count = appCodes.filter(has).length;
          return (
            <div key={app.app} style={{ border: "1px solid var(--border-dim)", borderRadius: 10, overflow: "hidden" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", background: "rgba(255,255,255,0.02)" }}>
                <button type="button" onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(app.app)) n.delete(app.app); else n.add(app.app); return n; })}
                  aria-expanded={!isCollapsed} style={{ background: "none", border: "none", color: "var(--text-100)", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, padding: 0 }}>
                  {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />} {app.label}
                </button>
                <span style={{ fontSize: 11, color: "var(--text-500)" }}>{count}/{appCodes.length}</span>
                {!readOnly && (
                  <button type="button" className="btn-secondary" style={{ marginInlineStart: "auto", padding: "3px 10px", fontSize: 11 }}
                    onClick={() => set(appCodes, !allOn(appCodes))}>
                    {allOn(appCodes) ? "Clear section" : "Select all"}
                  </button>
                )}
              </div>
              {!isCollapsed && (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th style={{ ...th, textAlign: "start" }}>{t("permissionMatrix.resource")}</th>
                        {ACTIONS.map((a) => <th key={a} style={th}>{ACTION_LABEL[a]}</th>)}
                        <th style={{ ...th, textAlign: "start" }}>{t("permissionMatrix.special")}</th>
                        {!readOnly && <th style={th} />}
                      </tr>
                    </thead>
                    <tbody>
                      {app.models.map((m) => {
                        const by = (a: string) => m.permissions.find((p) => p.action === a);
                        const custom = m.permissions.filter((p) => p.action === "custom");
                        const rowCodes = m.permissions.map((p) => p.code);
                        return (
                          <tr key={m.model} style={{ borderTop: "1px solid var(--border-dim)" }}>
                            <td style={{ ...td, color: "var(--text-100)" }}>
                              {m.label}<span style={{ color: "var(--text-500)", marginInlineStart: 6, fontSize: 11 }}>{m.label_en}</span>
                            </td>
                            {ACTIONS.map((a) => <Fragment key={a}>{cell(by(a), m.label)}</Fragment>)}
                            <td style={td}>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                {custom.map((p) => {
                                  const locked = inherited.has(p.code);
                                  return (
                                    <label key={p.code} title={locked ? `${inheritedLabel}` : p.code}
                                      style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, padding: "2px 8px", borderRadius: 999, border: "1px solid var(--border-dim)", color: has(p.code) ? "var(--text-100)" : "var(--text-500)", background: has(p.code) ? "rgba(58,143,224,0.12)" : "transparent", cursor: editable(p.code) ? "pointer" : "default" }}>
                                      <input type="checkbox" checked={has(p.code)} disabled={!editable(p.code)} onChange={() => toggle(p)} style={{ accentColor: "#3A8FE0" }} />
                                      {p.name}{locked && <Lock size={9} />}
                                    </label>
                                  );
                                })}
                              </div>
                            </td>
                            {!readOnly && (
                              <td style={{ ...td, textAlign: "end" }}>
                                <button type="button" className="btn-secondary" style={{ padding: "2px 8px", fontSize: 11 }} onClick={() => set(rowCodes, !allOn(rowCodes))}>
                                  {allOn(rowCodes) ? "None" : "All"}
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
            </div>
          );
        })}
      </div>
    </div>
  );
}

const th: React.CSSProperties = { padding: "6px 10px", fontSize: 10, fontWeight: 700, color: "var(--text-500)", textTransform: "uppercase", letterSpacing: 0.6, textAlign: "center", whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "6px 10px", verticalAlign: "middle" };
