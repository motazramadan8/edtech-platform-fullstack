/**
 * The permission grid's rules: the filter, what is checked (granted or inherited), what may be changed (never an
 * inherited or read-only box) and the bulk toggles. Shared by the current grid (PermissionMatrix.tsx) and the
 * redesigned one (pages/staff/v2/PermissionGrid.tsx); moved here unchanged from PermissionMatrix.tsx.
 */
import { useMemo, useState } from "react";
import type { CatalogApp, CatalogPermission } from "@/services/staffApi";
import { t } from "@/i18n";

export const ACTIONS = ["view", "add", "change", "delete"] as const;
export const ACTION_LABEL: Record<(typeof ACTIONS)[number], string> = {
  view: t("staffV2.actView"), add: t("staffV2.actAdd"), change: t("staffV2.actChange"), delete: t("staffV2.actDelete"),
};

export interface PermissionMatrixProps {
  catalog: CatalogApp[];
  value: Set<string>;
  onChange?: (next: Set<string>) => void;
  /** permissions already granted another way (e.g. through roles): shown checked + locked */
  inherited?: Set<string>;
  inheritedLabel?: string;
  readOnly?: boolean;
}

const NONE = new Set<string>();

export function usePermissionMatrix({ catalog, value, onChange, inherited = NONE, readOnly }: PermissionMatrixProps) {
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
  const toggleCollapsed = (app: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(app)) n.delete(app); else n.add(app); return n; });

  return { query, setQuery, collapsed, toggleCollapsed, filtered, has, editable, set, toggle, allOn, inherited };
}
