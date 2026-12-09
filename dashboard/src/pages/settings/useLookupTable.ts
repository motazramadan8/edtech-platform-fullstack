/**
 * One lookup table on the settings page: its page of rows (search, paging), and add, edit, activate / deactivate and
 * delete with the same confirms and bodies. Shared by the current and the redesigned settings screens; moved here
 * unchanged from SettingsPage.tsx. The tab list (TABS) stays in SettingsPage.tsx.
 */
import { useState, type ElementType } from "react";
import { usePage } from "@/lib/pagination";
import { useConfirm } from "@/lib/confirm";
import { apiErrorMessage } from "@/services/academicApi";
import {
  useCreateLookupMutation, useDeleteLookupMutation, useGetLookupPageQuery, useUpdateLookupMutation,
  type LookupResource, type SettingItem,
} from "@/services/settingsApi";
import { t } from "@/i18n";

export type FieldKey = "name" | "name_ar" | "name_en" | "label_ar" | "label_en";
export interface FieldDef { key: FieldKey; label: () => string; required: boolean; dir: "rtl" | "ltr" }

export interface TabDef {
  key: LookupResource;
  /** "app.model" — the Django model behind the tab (permission checks; the server enforces them too) */
  perm: string;
  label: () => string;
  hint?: () => string;
  icon: ElementType;
  color: string;
  fields: [FieldDef, FieldDef];
  /** label of the usage column ("questions", "notes"); omitted when the table has no usage count */
  usage?: () => string;
}

export const permOf = (tab: TabDef, action: "view" | "add" | "change" | "delete") => {
  const [app, model] = tab.perm.split(".");
  return `${app}.${action}_${model}`;
};

export type Draft = Partial<Record<FieldKey, string>>;

export function useLookupTable(tab: TabDef) {
  const [search, setSearch] = useState("");
  // each table its own page parameter (?nationalities_page=…): another table never mounts on this one's page
  const [page, setPage] = usePage(search, `${tab.key}_page`);
  const { data, isLoading, isFetching } = useGetLookupPageQuery({ resource: tab.key, page, search: search.trim() || undefined });
  const [createItem, { isLoading: creating }] = useCreateLookupMutation();
  const [updateItem] = useUpdateLookupMutation();
  const [deleteItem] = useDeleteLookupMutation();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>({});
  const [editing, setEditing] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<Draft>({});
  const [error, setError] = useState<string | null>(null);
  const [f1] = tab.fields;

  const missing = (d: Draft) => tab.fields.some((f) => f.required && !(d[f.key] ?? "").trim());
  const clean = (d: Draft) => Object.fromEntries(tab.fields.map((f) => [f.key, (d[f.key] ?? "").trim()]));

  async function run(action: () => Promise<unknown>, fallback: string) {
    setError(null);
    try { await action(); return true; } catch (err) { setError(apiErrorMessage(err, fallback)); return false; }
  }

  async function add() {
    if (missing(draft)) { setError(t("settings.fillRequired")); return; }
    const ok = await run(() => createItem({ resource: tab.key, body: { ...clean(draft), is_active: true, order: data?.count ?? 0 } }).unwrap(),
      t("settings.saveFailed"));
    if (ok) { setDraft({}); setAdding(false); }
  }

  async function save(item: SettingItem) {
    if (missing(editDraft)) { setError(t("settings.fillRequired")); return; }
    if (await run(() => updateItem({ resource: tab.key, id: item.id, body: clean(editDraft) }).unwrap(), t("settings.saveFailed"))) {
      setEditing(null);
    }
  }

  async function toggle(item: SettingItem) {
    await run(() => updateItem({ resource: tab.key, id: item.id, body: { is_active: !item.is_active } }).unwrap(), t("settings.saveFailed"));
  }

  async function remove(item: SettingItem) {
    const name = item[f1.key] ?? "";
    const used = item.usage_count ?? 0;
    if (used > 0) {
      // In use: deleting is refused by the server — offer the safe alternative right away.
      if (item.is_active && await confirm({
        title: t("settings.inUseTitle", { name }), message: t("settings.inUseBody", { count: used, what: (tab.usage?.() ?? "").toLowerCase() }),
        confirmLabel: t("settings.deactivate"),
      })) await toggle(item);
      return;
    }
    if (!(await confirm({ title: t("settings.deleteTitle", { name }), message: t("settings.itWillNoLongerBe"), tone: "danger", confirmLabel: t("settings.delete") }))) return;
    await run(() => deleteItem({ resource: tab.key, id: item.id }).unwrap(), t("settings.deleteFailed"));
  }

  /** Opening an item for editing: its current values in the draft (the same as the current page's edit button). */
  function startEdit(item: SettingItem) {
    setEditing(item.id); setError(null); setEditDraft(Object.fromEntries(tab.fields.map((f) => [f.key, item[f.key] ?? ""])));
  }
  /** Opening the add row (the same as the current page's add button). */
  function startAdd() { setAdding(true); setDraft({}); setError(null); }

  return {
    search, setSearch, page, setPage, data, isLoading, isFetching, creating, adding, setAdding, draft, setDraft,
    editing, setEditing, editDraft, setEditDraft, error, add, save, toggle, remove, startEdit, startAdd,
  };
}
