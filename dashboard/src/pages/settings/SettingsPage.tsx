import { useState } from "react";
import {
  BookOpen, Brain, Check, Clock, Globe, MapPin, Pencil, Plus, Search, StickyNote, Tags, ToggleLeft, ToggleRight,
  Trash2, X,
} from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { ErrorBox } from "@/components/lib/ui";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import { useConfirm } from "@/lib/confirm";
import { usePermissions } from "@/lib/permissions";
import { apiErrorMessage } from "@/services/academicApi";
import {
  useCreateLookupMutation, useDeleteLookupMutation, useGetLookupPageQuery, useUpdateLookupMutation,
  type LookupResource, type SettingItem,
} from "@/services/settingsApi";
import { t } from "@/i18n";

type FieldKey = "name" | "name_ar" | "name_en" | "label_ar" | "label_en";
interface FieldDef { key: FieldKey; label: () => string; required: boolean; dir: "rtl" | "ltr" }

interface TabDef {
  key: LookupResource;
  /** "app.model" — the Django model behind the tab (permission checks; the server enforces them too) */
  perm: string;
  label: () => string;
  hint?: () => string;
  icon: React.ElementType;
  color: string;
  fields: [FieldDef, FieldDef];
  /** label of the usage column ("questions", "notes"); omitted when the table has no usage count */
  usage?: () => string;
}

const AR: FieldDef = { key: "name_ar", label: () => t("settings.arabic"), required: true, dir: "rtl" };
const EN: FieldDef = { key: "name_en", label: () => t("settings.english"), required: true, dir: "ltr" };

/** Every editable lookup table. Add a row here (and a backend LookupViewSet) to add a new tab. */
const TABS: TabDef[] = [
  { key: "question-topics", perm: "courses.questiontopic", label: () => t("settings.questionTopics"),
    hint: () => t("settings.questionTopicsHint"), icon: Tags, color: "#3A8FE0", usage: () => t("settings.questions"),
    fields: [{ key: "name", label: () => t("settings.english"), required: true, dir: "ltr" },
      { key: "name_ar", label: () => t("settings.arabic"), required: false, dir: "rtl" }] },
  { key: "note-categories", perm: "settings_app.notecategory", label: () => t("settings.noteCategories"),
    hint: () => t("settings.noteCategoriesHint"), icon: StickyNote, color: "#E4A832", usage: () => t("settings.notes"),
    fields: [AR, EN] },
  { key: "nationalities", perm: "settings_app.nationality", label: () => t("settings.nationalities"), icon: Globe, color: "#3A8FE0", fields: [AR, EN] },
  { key: "governorates", perm: "settings_app.governorate", label: () => t("settings.governorates"), icon: MapPin, color: "#10B981", fields: [AR, EN] },
  { key: "education-systems", perm: "settings_app.educationsystem", label: () => t("settings.educationSystems"), icon: BookOpen, color: "#C99020", fields: [AR, EN] },
  { key: "contact-slots", perm: "settings_app.contacttimeslot", label: () => t("settings.contactSlots"), icon: Clock, color: "#A78BFA",
    fields: [{ ...AR, key: "label_ar" }, { ...EN, key: "label_en" }] },
  { key: "english-levels", perm: "settings_app.englishlevel", label: () => t("settings.englishLevels"), icon: Brain, color: "#F59E0B", fields: [AR, EN] },
];

const permOf = (tab: TabDef, action: "view" | "add" | "change" | "delete") => {
  const [app, model] = tab.perm.split(".");
  return `${app}.${action}_${model}`;
};

type Draft = Partial<Record<FieldKey, string>>;

function LookupTable({ tab, allowed }: { tab: TabDef; allowed: { add: boolean; change: boolean; delete: boolean } }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = usePage(search);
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
  const [f1, f2] = tab.fields;
  const cols = `minmax(0,1fr) minmax(0,1fr)${tab.usage ? " 90px" : ""} 64px 80px`;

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

  const input = (d: Draft, set: (d: Draft) => void, f: FieldDef, onEnter: () => void, autoFocus = false) => (
    <input className="ce-input" autoFocus={autoFocus} dir={f.dir} value={d[f.key] ?? ""} aria-label={f.label()}
      placeholder={`${f.label()}${f.required ? " *" : ""}`} maxLength={120}
      onChange={(e) => set({ ...d, [f.key]: e.target.value })} onKeyDown={(e) => e.key === "Enter" && onEnter()}
      style={{ padding: "6px 10px", fontSize: 12 }} />
  );

  return (
    <div>
      {tab.hint && <p style={{ fontSize: 12, color: "var(--text-500)", marginBottom: 14, lineHeight: 1.6 }}>{tab.hint()}</p>}
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
        <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 320 }}>
          <Search size={13} style={{ position: "absolute", insetInlineStart: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-500)" }} />
          <input className="ce-input" style={{ paddingInlineStart: 34 }} value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder={t("settings.search")} aria-label={t("settings.search")} />
        </div>
        {allowed.add && !adding && (
          <button className="btn-primary" style={{ fontSize: 12 }} onClick={() => { setAdding(true); setDraft({}); setError(null); }}>
            <Plus size={13} /> {t("settings.addItem")}
          </button>
        )}
      </div>

      <ErrorBox message={error} />

      <div className="ce-card" style={{ overflow: "hidden", opacity: isFetching && !isLoading ? 0.7 : 1 }}>
        <div style={{ overflowX: "auto" }}>
        <div style={{ minWidth: tab.usage ? 600 : 520 }}>
        <div style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "8px 16px", borderBottom: "1px solid var(--border-dim)",
          fontSize: 10, fontWeight: 700, color: "var(--border-bright)", textTransform: "uppercase", letterSpacing: 0.8 }}>
          <div>{f1.label()}{f1.required && " *"}</div>
          <div>{f2.label()}{f2.required && " *"}</div>
          {tab.usage && <div>{tab.usage()}</div>}
          <div>{t("settings.active")}</div>
          <div />
        </div>

        {adding && (
          <div style={{ display: "grid", gridTemplateColumns: cols, gap: 10, padding: "10px 16px", borderBottom: "1px solid var(--border-dim)",
            alignItems: "center", background: `${tab.color}0D` }}>
            {input(draft, setDraft, f1, add, true)}
            {input(draft, setDraft, f2, add)}
            {tab.usage && <div />}
            <div />
            <div style={{ display: "flex", gap: 4 }}>
              <button className="btn-primary" style={{ padding: "6px 10px" }} disabled={creating} onClick={add} aria-label={t("settings.save")}><Check size={12} /></button>
              <button className="btn-secondary" style={{ padding: "6px 10px" }} onClick={() => setAdding(false)} aria-label={t("settings.cancel")}><X size={12} /></button>
            </div>
          </div>
        )}

        {isLoading ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--text-500)" }}>{t("settings.loading")}</div>
        ) : !data?.results.length && !adding ? (
          <div style={{ textAlign: "center", padding: "40px 20px", color: "var(--text-500)", fontSize: 13 }}>
            {search ? t("settings.noMatches") : t("settings.noItemsYetAddYour")}
          </div>
        ) : data?.results.map((item) => editing === item.id ? (
          <div key={item.id} style={{ display: "grid", gridTemplateColumns: cols, gap: 10, padding: "10px 16px", borderBottom: "1px solid var(--border-dim)", alignItems: "center" }}>
            {input(editDraft, setEditDraft, f1, () => save(item), true)}
            {input(editDraft, setEditDraft, f2, () => save(item))}
            {tab.usage && <div style={{ fontSize: 12, color: "var(--text-500)" }}>{item.usage_count ?? 0}</div>}
            <div />
            <div style={{ display: "flex", gap: 4 }}>
              <button className="btn-primary" style={{ padding: "6px 10px" }} onClick={() => save(item)} aria-label={t("settings.save")}><Check size={12} /></button>
              <button className="btn-secondary" style={{ padding: "6px 10px" }} onClick={() => setEditing(null)} aria-label={t("settings.cancel")}><X size={12} /></button>
            </div>
          </div>
        ) : (
          <div key={item.id} className="ce-row" style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "11px 16px", alignItems: "center", opacity: item.is_active ? 1 : 0.6 }}>
            <div style={{ fontSize: 13, color: "var(--text-100)" }}><bdi dir={f1.dir}>{item[f1.key] || "—"}</bdi></div>
            <div style={{ fontSize: 13, color: "var(--text-300)" }}><bdi dir={f2.dir}>{item[f2.key] || "—"}</bdi></div>
            {tab.usage && <div style={{ fontSize: 12, color: item.usage_count ? "var(--text-100)" : "var(--text-500)" }}>{item.usage_count ?? 0}</div>}
            <button onClick={() => toggle(item)} disabled={!allowed.change} aria-pressed={item.is_active}
              title={item.is_active ? t("settings.active") : t("settings.inactive")}
              style={{ background: "none", border: "none", cursor: allowed.change ? "pointer" : "default", padding: 4, display: "flex",
                color: item.is_active ? "#10B981" : "var(--text-500)" }}>
              {item.is_active ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}
            </button>
            <div style={{ display: "flex", gap: 4 }}>
              {allowed.change && (
                <button className="ce-icon-btn" aria-label={t("settings.edit")}
                  onClick={() => { setEditing(item.id); setError(null); setEditDraft(Object.fromEntries(tab.fields.map((f) => [f.key, item[f.key] ?? ""]))); }}>
                  <Pencil size={12} />
                </button>
              )}
              {allowed.delete && (
                <button className="ce-icon-btn" aria-label={t("settings.delete")} onClick={() => remove(item)} style={{ color: "#FCA5A5" }}>
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          </div>
        ))}
        </div>
        </div>
        {data && <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("settings.items")} />}
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { can } = usePermissions();
  const tabs = TABS.filter((tab) => can(permOf(tab, "view")));
  const [active, setActive] = useState<LookupResource | undefined>(tabs[0]?.key);
  const tab = tabs.find((x) => x.key === active) ?? tabs[0];

  return (
    <div>
      <TopBar title={t("settings.settings")} subtitle={t("settings.managePlatformLookupTables")} />
      <div style={{ padding: 28 }}>
        <div role="tablist" style={{ display: "flex", gap: 6, marginBottom: 22, flexWrap: "wrap" }}>
          {tabs.map(({ key, label, icon: Icon, color }) => (
            <button key={key} role="tab" aria-selected={tab?.key === key} onClick={() => setActive(key)} style={{
              display: "flex", alignItems: "center", gap: 7, padding: "8px 14px", borderRadius: 10, fontSize: 12, fontWeight: 600,
              border: "none", cursor: "pointer", fontFamily: "inherit",
              background: tab?.key === key ? `${color}1A` : "transparent",
              color: tab?.key === key ? color : "var(--text-500)",
              boxShadow: tab?.key === key ? `0 0 0 1px ${color}45` : "0 0 0 1px var(--border-dim)",
            }}>
              <Icon size={13} /> {label()}
            </button>
          ))}
        </div>
        {tab ? (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <tab.icon size={15} style={{ color: tab.color }} />
              <h2 style={{ fontSize: 14, fontWeight: 600, color: "var(--text-100)" }}>{tab.label()}</h2>
            </div>
            <LookupTable key={tab.key} tab={tab}
              allowed={{ add: can(permOf(tab, "add")), change: can(permOf(tab, "change")), delete: can(permOf(tab, "delete")) }} />
          </>
        ) : null}
      </div>
    </div>
  );
}
