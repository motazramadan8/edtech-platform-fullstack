import { useState } from "react";
import { Plus, Trash2, Globe, MapPin, BookOpen, Clock, Brain, Pencil, Check, X, ToggleLeft, ToggleRight } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import {
  useGetLookupPageQuery,
  useCreateNationalityMutation, useUpdateNationalityMutation, useDeleteNationalityMutation,
  useCreateGovernorateMutation, useUpdateGovernorateMutation, useDeleteGovernorateMutation,
  useCreateEducationSystemMutation, useUpdateEducationSystemMutation, useDeleteEducationSystemMutation,
  useCreateContactSlotMutation, useUpdateContactSlotMutation, useDeleteContactSlotMutation,
  useCreateEnglishLevelMutation, useUpdateEnglishLevelMutation, useDeleteEnglishLevelMutation,
} from "@/services/settingsApi";
import type { LookupResource, SettingItem } from "@/services/settingsApi";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import { useConfirm } from "@/lib/confirm";
import { usePermissions } from "@/lib/permissions";
import { t } from "@/i18n";

type TabKey = "nationalities" | "governorates" | "education_systems" | "contact_slots" | "english_levels";

/** Django model codename behind each tab (permission checks). */
const MODEL: Record<TabKey, string> = {
  nationalities: "nationality", governorates: "governorate", education_systems: "educationsystem",
  contact_slots: "contacttimeslot", english_levels: "englishlevel",
};

const RESOURCE: Record<TabKey, LookupResource> = {
  nationalities: "nationalities", governorates: "governorates", education_systems: "education-systems",
  contact_slots: "contact-slots", english_levels: "english-levels",
};

const TABS: { key: TabKey; label: string; icon: React.ElementType; color: string; isLabel: boolean }[] = [
  { key: "nationalities",     label: t("settings.nationalities"),     icon: Globe,    color: "#3A8FE0", isLabel: false },
  { key: "governorates",      label: t("settings.governorates"),      icon: MapPin,   color: "#10B981", isLabel: false },
  { key: "education_systems", label: t("settings.educationSystems"), icon: BookOpen, color: "#C99020", isLabel: false },
  { key: "contact_slots",     label: t("settings.contactSlots"),     icon: Clock,    color: "#A78BFA", isLabel: true  },
  { key: "english_levels",    label: t("settings.englishLevels"),    icon: Brain,    color: "#F59E0B", isLabel: false },
];

interface LookupPanelProps {
  items?: SettingItem[];
  /** total rows across all pages (new items are appended after the last one) */
  total: number;
  footer?: React.ReactNode;
  /** what the user's roles allow on this table (the server enforces it too) */
  allowed: { add: boolean; change: boolean; delete: boolean };
  isLoading: boolean;
  isLabel: boolean;
  color: string;
  onCreate: (data: Partial<SettingItem>) => unknown;
  onUpdate: (data: { id: number } & Partial<SettingItem>) => unknown;
  onDelete: (id: number) => unknown;
}

function LookupPanel({ items = [], total, footer, allowed, isLoading, isLabel, color, onCreate, onUpdate, onDelete }: LookupPanelProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({ ar: "", en: "" });
  const [editing, setEditing] = useState<number | null>(null);
  const [editForm, setEditForm] = useState({ ar: "", en: "" });
  const confirm = useConfirm();

  const arField = isLabel ? "label_ar" : "name_ar";
  const enField = isLabel ? "label_en" : "name_en";

  async function handleAdd() {
    if (!addForm.ar.trim()) return;
    await onCreate({ [arField]: addForm.ar, [enField]: addForm.en || undefined, is_active: true, order: total });
    setAddForm({ ar: "", en: "" });
    setShowAdd(false);
  }

  function startEdit(item: SettingItem) {
    setEditing(item.id);
    setEditForm({
      ar: (isLabel ? item.label_ar : item.name_ar) ?? "",
      en: (isLabel ? item.label_en : item.name_en) ?? "",
    });
  }

  async function handleSave(item: SettingItem) {
    await onUpdate({ id: item.id, [arField]: editForm.ar, [enField]: editForm.en || undefined });
    setEditing(null);
  }

  if (isLoading) {
    return <div style={{ textAlign: "center", padding: "48px", color: "#4A6480" }}>{t("settings.loading")}</div>;
  }

  return (
    <div>
      {/* Add form */}
      {showAdd && (
        <div style={{ marginBottom: 12, padding: 16, borderRadius: 10, background: `${color}08`, border: `1px solid ${color}25` }}>
          <p style={{ fontSize: 11, color, marginBottom: 10, fontWeight: 600 }}>{t("settings.newEntry")}</p>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              autoFocus
              className="ce-input"
              placeholder={isLabel ? "Arabic label..." : "Arabic name..."}
              value={addForm.ar}
              onChange={(e) => setAddForm({ ...addForm, ar: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && handleAdd()}
              style={{ flex: 1 }}
            />
            <input
              className="ce-input"
              placeholder={isLabel ? "English label..." : "English name..."}
              value={addForm.en}
              onChange={(e) => setAddForm({ ...addForm, en: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && handleAdd()}
              style={{ flex: 1 }}
            />
            <button className="btn-primary" style={{ padding: "0 14px", height: 38, flexShrink: 0 }} onClick={handleAdd}>
              <Check size={13} />
            </button>
            <button className="btn-secondary" style={{ padding: "0 10px", height: 38, flexShrink: 0 }} onClick={() => setShowAdd(false)}>
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {/* List */}
      {items.length === 0 && !showAdd ? (
        <div style={{ textAlign: "center", padding: "48px 20px", color: "#4A6480", fontSize: 13 }}>
          {t("settings.noItemsYetAddYour")}
        </div>
      ) : items.length > 0 && (
        <div className="ce-card" style={{ overflow: "hidden", marginBottom: 10 }}>
          <div style={{
            display: "grid", gridTemplateColumns: "1fr 1fr auto auto",
            gap: 12, padding: "8px 16px", borderBottom: "1px solid #1A2E48",
            fontSize: 10, fontWeight: 700, color: "#2E5080", textTransform: "uppercase", letterSpacing: 0.8,
          }}>
            <div>{t("settings.arabic")}</div>
            <div>{t("settings.english")}</div>
            <div>{t("settings.active")}</div>
            <div></div>
          </div>
          {items.map((item) =>
            editing === item.id ? (
              <div
                key={item.id}
                style={{
                  display: "grid", gridTemplateColumns: "1fr 1fr auto auto",
                  gap: 10, padding: "10px 16px", borderBottom: "1px solid #1A2E48", alignItems: "center",
                }}
              >
                <input
                  autoFocus
                  className="ce-input"
                  value={editForm.ar}
                  onChange={(e) => setEditForm({ ...editForm, ar: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && handleSave(item)}
                  style={{ padding: "6px 10px", fontSize: 12 }}
                />
                <input
                  className="ce-input"
                  value={editForm.en}
                  onChange={(e) => setEditForm({ ...editForm, en: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && handleSave(item)}
                  style={{ padding: "6px 10px", fontSize: 12 }}
                />
                <button className="btn-primary" style={{ padding: "6px 10px" }} onClick={() => handleSave(item)}>
                  <Check size={12} />
                </button>
                <button className="btn-secondary" style={{ padding: "6px 10px" }} onClick={() => setEditing(null)}>
                  <X size={12} />
                </button>
              </div>
            ) : (
              <div
                key={item.id}
                className="ce-row"
                style={{
                  display: "grid", gridTemplateColumns: "1fr 1fr auto auto",
                  gap: 12, padding: "12px 16px", alignItems: "center",
                }}
              >
                <div style={{ fontSize: 13, color: "#EDF2FA" }}>
                  {isLabel ? item.label_ar : item.name_ar}
                </div>
                <div style={{ fontSize: 13, color: "#8FA8CC" }}>
                  {isLabel ? item.label_en : item.name_en}
                </div>
                <button
                  onClick={() => onUpdate({ id: item.id, is_active: !item.is_active })}
                  disabled={!allowed.change}
                  title={!allowed.change ? (item.is_active ? "Active" : "Inactive") : item.is_active ? "Deactivate" : "Activate"}
                  style={{ background: "none", border: "none", cursor: allowed.change ? "pointer" : "default", padding: "4px", color: item.is_active ? "#10B981" : "#4A6480", display: "flex" }}
                >
                  {item.is_active ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}
                </button>
                <div style={{ display: "flex", gap: 4 }}>
                  {allowed.change && <button
                    onClick={() => startEdit(item)}
                    style={{ padding: "4px 8px", borderRadius: 6, border: "none", background: "rgba(26,95,160,0.15)", color: "#3A8FE0", cursor: "pointer" }}
                  >
                    <Pencil size={11} />
                  </button>}
                  {allowed.delete && <button
                    onClick={async () => { if (await confirm({ title: `Delete “${item.name_ar ?? item.label_ar ?? "this item"}”?`, message: t("settings.itWillNoLongerBe"), tone: "danger", confirmLabel: t("settings.delete") })) onDelete(item.id); }}
                    style={{ padding: "4px 8px", borderRadius: 6, border: "none", background: "rgba(239,68,68,0.1)", color: "#FCA5A5", cursor: "pointer" }}
                  >
                    <Trash2 size={11} />
                  </button>}
                </div>
              </div>
            )
          )}
          {footer}
        </div>
      )}

      {!showAdd && allowed.add && (
        <button
          className="btn-secondary"
          style={{ fontSize: 12 }}
          onClick={() => { setShowAdd(true); setAddForm({ ar: "", en: "" }); }}
        >
          <Plus size={13} /> {t("settings.addItem")}
        </button>
      )}
    </div>
  );
}

export function SettingsPage() {
  const { can } = usePermissions();
  const tabs = TABS.filter((tab) => can(`settings_app.view_${MODEL[tab.key]}`));
  const [activeTab, setActiveTab] = useState<TabKey>(() => tabs[0]?.key ?? "nationalities");
  const allowed = (action: "add" | "change" | "delete") => can(`settings_app.${action}_${MODEL[activeTab]}`);

  const [page, setPage] = usePage(activeTab);
  const { data: pageData, isLoading } = useGetLookupPageQuery({ resource: RESOURCE[activeTab], page });

  const [createN] = useCreateNationalityMutation();
  const [updateN] = useUpdateNationalityMutation();
  const [deleteN] = useDeleteNationalityMutation();
  const [createG] = useCreateGovernorateMutation();
  const [updateG] = useUpdateGovernorateMutation();
  const [deleteG] = useDeleteGovernorateMutation();
  const [createE] = useCreateEducationSystemMutation();
  const [updateE] = useUpdateEducationSystemMutation();
  const [deleteE] = useDeleteEducationSystemMutation();
  const [createC] = useCreateContactSlotMutation();
  const [updateC] = useUpdateContactSlotMutation();
  const [deleteC] = useDeleteContactSlotMutation();
  const [createL] = useCreateEnglishLevelMutation();
  const [updateL] = useUpdateEnglishLevelMutation();
  const [deleteL] = useDeleteEnglishLevelMutation();

  const tabData: Record<TabKey, {
    create: (data: Partial<SettingItem>) => unknown;
    update: (data: { id: number } & Partial<SettingItem>) => unknown;
    remove: (id: number) => unknown;
  }> = {
    nationalities:     { create: createN, update: updateN, remove: deleteN },
    governorates:      { create: createG, update: updateG, remove: deleteG },
    education_systems: { create: createE, update: updateE, remove: deleteE },
    contact_slots:     { create: createC, update: updateC, remove: deleteC },
    english_levels:    { create: createL, update: updateL, remove: deleteL },
  };

  const currentTab = TABS.find((tab) => tab.key === activeTab)!;
  const { create, update, remove } = tabData[activeTab];

  return (
    <div>
      <TopBar title={t("settings.settings")} subtitle={t("settings.managePlatformLookupTables")} />
      <div style={{ padding: "28px" }}>

        {/* Tab bar */}
        <div style={{ display: "flex", gap: 6, marginBottom: 24, flexWrap: "wrap" }}>
          {tabs.map(({ key, label, icon: Icon, color }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              style={{
                display: "flex", alignItems: "center", gap: 7,
                padding: "8px 14px", borderRadius: 10, fontSize: 12, fontWeight: 600,
                border: "none", cursor: "pointer", fontFamily: "'Alexandria', sans-serif",
                transition: "all 0.18s",
                background: activeTab === key ? `${color}1A` : "transparent",
                color: activeTab === key ? color : "#4A6480",
                boxShadow: activeTab === key ? `0 0 0 1px ${color}45` : "0 0 0 1px #1A2E48",
              }}
            >
              <Icon size={13} />
              {label}
              {activeTab === key && (
                <span style={{
                  background: color, color: "white", borderRadius: 20,
                  padding: "1px 7px", fontSize: 10, fontWeight: 700,
                }}>
                  {pageData?.count ?? 0}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Current tab header */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <currentTab.icon size={15} style={{ color: currentTab.color }} />
          <span style={{ fontSize: 14, fontWeight: 600, color: "#EDF2FA" }}>{currentTab.label}</span>
        </div>

        <LookupPanel
          key={activeTab}
          items={pageData?.results}
          total={pageData?.count ?? 0}
          allowed={{ add: allowed("add"), change: allowed("change"), delete: allowed("delete") }}
          footer={pageData && <Pager page={pageData.page ?? page} total={pageData.count} onChange={setPage} label={t("settings.items")} />}
          isLoading={isLoading}
          isLabel={currentTab.isLabel}
          color={currentTab.color}
          onCreate={create}
          onUpdate={update}
          onDelete={remove}
        />
      </div>
    </div>
  );
}
