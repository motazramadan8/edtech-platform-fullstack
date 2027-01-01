/**
 * The redesigned settings screen (wave 4 G5, docs/design/redesign.md §3.2), drawn for staff_ui_v2 = 'v2' by
 * SettingsPage. The same tabs (TABS, passed in by ../SettingsPage), each shown only with its view permission, and per table the
 * same add / change / delete permissions (permOf), the same calls, bodies and confirms through the shared
 * useLookupTable: add, edit in the row, activate / deactivate, delete (or deactivate when the item is in use).
 */
import { useState } from "react";
import { Check, Pencil, Plus, Smartphone, Trash2, X } from "lucide-react";
import { StaffSurface } from "@/components/StaffSurface";
import { EmptyState } from "@/components/kit/list";
import { Alert, Btn, Card, Chip, Input, Muted, SearchInput, StaffTopBar, Table, TablePager, Tabs, type Column } from "@/components/kit/ui";
import { FOCUS } from "@/components/kit/styles";
import { t } from "@/i18n";
import { useFeature } from "@/lib/features";
import { usePermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import type { LookupResource, SettingItem } from "@/services/settingsApi";
import { permOf, useLookupTable, type Draft, type FieldDef, type TabDef } from "../useLookupTable";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";
import { DeviceLimitPanel } from "./DeviceLimitPanel";

/** The academy's number of devices is for who may see (change) all the settings tables (backend/devices/views.py). */
const DEVICE_LIMIT_TABLES = ["nationality", "governorate", "educationsystem", "contacttimeslot", "englishlevel", "notecategory"];

export function SettingsV2({ tabs: all }: { tabs: TabDef[] }) {
  const { can } = usePermissions();
  const tabs = all.filter((tab) => can(permOf(tab, "view")));
  const [active, setActive] = useState<LookupResource | "student-devices" | undefined>(tabs[0]?.key);
  const mayAll = (verb: "view" | "change") => DEVICE_LIMIT_TABLES.every((table) => can(`settings_app.${verb}_${table}`));
  const devices = useFeature("device_limit") && mayAll("view");
  const onDevices = devices && active === "student-devices";
  const tab = tabs.find((x) => x.key === active) ?? tabs[0];

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-screen="settings-v2" className="flex flex-1 flex-col">
        <StaffTopBar title={t("settings.settings")} eyebrow={t("settings.managePlatformLookupTables")} />
        <div className="flex flex-col gap-4 p-5 lg:p-7">
          {tab && (
            <Tabs label={t("settingsV2.tables")} value={onDevices ? "student-devices" : tab.key} onChange={setActive} className="flex-wrap"
              tabs={[
                ...tabs.map(({ key, label, icon: Icon }) => ({ id: key, label: <><Icon size={15} aria-hidden="true" /> {label()}</> })),
                ...(devices ? [{ id: "student-devices" as const, label: <><Smartphone size={15} aria-hidden="true" /> {t("devices.settingsTitle")}</> }] : []),
              ]} />
          )}
          {onDevices ? <DeviceLimitPanel canChange={mayAll("change")} /> : tab ? (
            <LookupTable key={tab.key} tab={tab}
              allowed={{ add: can(permOf(tab, "add")), change: can(permOf(tab, "change")), delete: can(permOf(tab, "delete")) }} />
          ) : null}
        </div>
      </div>
    </StaffSurface>
  );
}

function LookupTable({ tab, allowed }: { tab: TabDef; allowed: { add: boolean; change: boolean; delete: boolean } }) {
  const readOnly = useReadOnly();
  const {
    search, setSearch, page, setPage, data, isLoading, isFetching, creating, adding, setAdding, draft, setDraft,
    editing, setEditing, editDraft, setEditDraft, error, add, save, toggle, remove, startEdit, startAdd,
  } = useLookupTable(tab);
  const [f1, f2] = tab.fields;

  const input = (d: Draft, set: (d: Draft) => void, f: FieldDef, onEnter: () => void, autoFocus = false) => (
    <Input autoFocus={autoFocus} dir={f.dir} value={d[f.key] ?? ""} aria-label={f.label()}
      placeholder={`${f.label()}${f.required ? " *" : ""}`} maxLength={120} className="h-9"
      onChange={(e) => set({ ...d, [f.key]: e.target.value })} onKeyDown={(e) => e.key === "Enter" && !readOnly && onEnter()} />
  );
  const header = (f: FieldDef) => `${f.label()}${f.required ? " *" : ""}`;
  const isEditing = (item: SettingItem) => editing === item.id;

  const columns: Column<SettingItem>[] = [
    { key: f1.key, header: header(f1), cell: (item) => isEditing(item)
      ? input(editDraft, setEditDraft, f1, () => save(item), true)
      : <bdi dir={f1.dir} className="font-medium">{item[f1.key] || "—"}</bdi> },
    { key: f2.key, header: header(f2), cell: (item) => isEditing(item)
      ? input(editDraft, setEditDraft, f2, () => save(item))
      : <bdi dir={f2.dir} className="text-ui-ink-soft">{item[f2.key] || "—"}</bdi> },
    ...(tab.usage ? [{ key: "usage", header: tab.usage(), cell: (item: SettingItem) => (
      <span className={item.usage_count ? "text-ui-ink" : "text-ui-ink-muted"}>{item.usage_count ?? 0}</span>
    ) }] : []),
    { key: "active", header: t("settings.active"), cell: (item) => isEditing(item) ? null : (
      <WriteAction><button type="button" onClick={() => toggle(item)} disabled={!allowed.change} aria-pressed={item.is_active}
        aria-label={t("settingsV2.activeOf", { name: item[f1.key] ?? "" })}
        title={item.is_active ? t("settings.active") : t("settings.inactive")}
        className={cn("inline-flex items-center gap-2 rounded-full disabled:cursor-default", FOCUS)}>
        <span aria-hidden="true" className={cn("relative h-5 w-9 rounded-full transition", item.is_active ? "bg-ui-good" : "bg-ui-line-strong")}>
          <span className={cn("absolute top-0.5 size-4 rounded-full bg-ui-card shadow-sm transition-all", item.is_active ? "end-0.5" : "start-0.5")} />
        </span>
        <span className="sr-only">{item.is_active ? t("settings.active") : t("settings.inactive")}</span>
      </button></WriteAction>
    ) },
    { key: "actions", header: <span className="sr-only">{t("settingsV2.actions")}</span>, cell: (item) => isEditing(item) ? (
      <div className="flex gap-1.5">
        <WriteAction><Btn size="icon" tone="primary" onClick={() => save(item)} aria-label={t("settings.save")}><Check size={15} aria-hidden="true" /></Btn></WriteAction>
        <Btn size="icon" onClick={() => setEditing(null)} aria-label={t("settings.cancel")}><X size={15} aria-hidden="true" /></Btn>
      </div>
    ) : (
      <div className="flex gap-1.5">
        {allowed.change && <WriteAction><Btn size="icon" aria-label={t("settings.edit")} onClick={() => startEdit(item)} data-action="edit"><Pencil size={15} aria-hidden="true" /></Btn></WriteAction>}
        {allowed.delete && <WriteAction><Btn size="icon" tone="danger" aria-label={t("settings.delete")} onClick={() => remove(item)}><Trash2 size={15} aria-hidden="true" /></Btn></WriteAction>}
      </div>
    ) },
  ];

  const empty = isLoading ? t("settings.loading") : (
    <EmptyState title={search ? t("settings.noMatches") : t("settings.noItemsYetAddYour")} />
  );

  return (
    <div data-lookup={tab.key} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <tab.icon size={17} aria-hidden="true" className="text-ui-primary-ink" />
        <h2 className="m-0 font-ui-display text-base font-semibold">{tab.label()}</h2>
        {data && <Chip>{t("settingsV2.count", { count: data.count })}</Chip>}
      </div>
      {tab.hint && <Muted className="max-w-3xl leading-relaxed">{tab.hint()}</Muted>}
      <div className="flex flex-wrap items-center gap-3">
        <SearchInput label={t("settings.search")} className="w-full max-w-80" value={search} onChange={(e) => setSearch(e.target.value)} />
        {allowed.add && !adding && (
          <WriteAction><Btn tone="primary" className="ms-auto" onClick={startAdd} data-action="add-item"><Plus size={16} aria-hidden="true" /> {t("settings.addItem")}</Btn></WriteAction>
        )}
      </div>

      <Alert message={error} />

      {adding && (
        <Card className="flex flex-wrap items-center gap-2 p-3" >
          <span className="text-[13px] font-semibold text-ui-ink-soft">{t("settings.newEntry")}</span>
          <div className="min-w-48 flex-1">{input(draft, setDraft, f1, add, true)}</div>
          <div className="min-w-48 flex-1">{input(draft, setDraft, f2, add)}</div>
          <WriteAction><Btn size="icon" tone="primary" disabled={creating} onClick={add} aria-label={t("settings.save")}><Check size={15} aria-hidden="true" /></Btn></WriteAction>
          <Btn size="icon" onClick={() => setAdding(false)} aria-label={t("settings.cancel")}><X size={15} aria-hidden="true" /></Btn>
        </Card>
      )}

      <Table caption={tab.label()} columns={columns} rows={isLoading ? [] : data?.results ?? []} rowKey={(item) => item.id}
        busy={isFetching && !isLoading} empty={empty} />
      {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} />}
    </div>
  );
}
