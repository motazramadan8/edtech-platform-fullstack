/**
 * The redesigned Staff & permissions screen (wave 4 G5, docs/design/redesign.md §3.2), drawn for staff_ui_v2 = 'v2'
 * by StaffPage. The same calls, guards and bodies as the current page through the shared hooks (../useStaffPage):
 * staff users (search, pages, create, edit, new password, sign out everywhere, disable / enable, delete, each after
 * the current confirm) and roles (create, rename, permissions, duplicate, delete). Who may act stays the same: a row's
 * actions only for `can_manage_staff`, never on yourself, and a superuser row only for a superuser; "Edit me" for a
 * superuser; roles editable by superusers only, built-in roles read-only. The server enforces every rule.
 */
import { useState } from "react";
import { Copy, KeyRound, LogOut, Pencil, Plus, ShieldCheck, Trash2, Users } from "lucide-react";
import { StaffSurface } from "@/components/StaffSurface";
import { EmptyState, Notice } from "@/components/kit/list";
import {
  Alert, Btn, Card, CardTitle, Chip, Field, Input, InspectorPanel, Muted, SearchInput, StaffTopBar, Status, Table, TablePager, Tabs,
  type Column,
} from "@/components/kit/ui";
import { FOCUS } from "@/components/kit/styles";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useStaffMeQuery, type CatalogApp, type Role, type StaffMember } from "@/services/staffApi";
import { roleLabel } from "@/lib/roles";
import { fmt, ROLE_INFO, useRoleEditor, useRolesList, useStaffUsers } from "../useStaffPage";
import { PermissionGrid } from "./PermissionGrid";
import { ResetPasswordDialog, StaffEditorDialog } from "./StaffDialogs";
import { WriteAction } from "@/components/WriteAction";

type Tab = "users" | "roles";

export function StaffV2() {
  const [tab, setTab] = useState<Tab>("users");
  const { data: me } = useStaffMeQuery();
  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-screen="staff-v2" className="flex flex-1 flex-col">
        <StaffTopBar title={t("staff.staffPermissions")} eyebrow={t("staff.staffAccountsRolesAndFine")} />
        <div className="flex flex-col gap-4 p-5 lg:p-7">
          <Tabs label={t("staffV2.sections")} value={tab} onChange={setTab} tabs={[
            { id: "users", label: <><Users size={15} aria-hidden="true" /> {t("staff.staffUsers")}</> },
            { id: "roles", label: <><ShieldCheck size={15} aria-hidden="true" /> {t("staff.rolesPermissions")}</> },
          ]} />
          {me && !me.can_manage_staff && <Notice tone="warn">{t("staff.youCanViewStaffAnd")}</Notice>}
          {tab === "users" ? <UsersPanel /> : <RolesPanel />}
        </div>
      </div>
    </StaffSurface>
  );
}

/* ═══ Users ═══════════════════════════════════════════════════════════════ */
function UsersPanel() {
  const {
    me, search, setSearch, page, setPage, data, isLoading, rows, editing, setEditing, resetFor, setResetFor,
    error, notice, setNotice, canManage, manageable, toggleActive, onLogout, onDelete,
  } = useStaffUsers();

  const name = (s: StaffMember) => s.full_name || s.phone_number;
  const columns: Column<StaffMember>[] = [
    { key: "member", header: t("staffV2.member"), cell: (s) => (
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className={cn("grid size-9 shrink-0 place-items-center rounded-xl text-[13px] font-bold",
          s.is_superuser ? "bg-ui-tint-accent text-ui-accent-ink" : "bg-ui-tint-primary text-ui-primary-ink")}>
          {name(s).charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 font-semibold">
            {s.full_name ? <bdi>{s.full_name}</bdi> : <span className="font-normal text-ui-ink-muted">{t("staff.noName")}</span>}
            {s.id === me?.id && <Chip tone="accent">{t("staff.you")}</Chip>}
          </div>
          <div dir="ltr" className="text-start font-mono text-xs text-ui-ink-muted">{s.phone_number}</div>
        </div>
      </div>
    ) },
    { key: "access", header: t("staffV2.access"), cell: (s) => (
      <div className="flex flex-wrap gap-1.5">
        {s.is_superuser
          ? <Chip tone="accent"><ShieldCheck size={12} aria-hidden="true" /> {t("staff.superuserAllPermissions")}</Chip>
          : s.roles.length
            ? s.roles.map((r) => <Chip key={r} tone="primary">{roleLabel(r)}</Chip>)
            : <Chip>{t("staff.noRole")}</Chip>}
        {!s.is_superuser && s.direct_permissions.length > 0 && (
          <span title={s.direct_permissions.join("\n")}><Chip>{t("staffV2.extraCount", { count: s.direct_permissions.length })}</Chip></span>
        )}
      </div>
    ) },
    { key: "status", header: t("staffV2.status"), cell: (s) => (
      <Chip tone={s.is_active ? "good" : "bad"} dot>{s.is_active ? t("staffV2.active") : t("staffV2.disabled")}</Chip>
    ) },
    { key: "login", header: t("staffV2.lastLogin"), cell: (s) => (
      <bdi className="whitespace-nowrap text-ui-ink-muted">{s.last_login ? fmt(s.last_login) : t("staffV2.never")}</bdi>
    ) },
    { key: "actions", header: <span className="sr-only">{t("staffV2.actions")}</span>, align: "end", cell: (s) => (
      <div className="flex flex-wrap justify-end gap-1.5">
        {manageable(s) && (
          <>
            <WriteAction><Btn size="icon" title={t("staff.edit")} aria-label={t("staff.edit")} onClick={() => setEditing(s)}><Pencil size={15} aria-hidden="true" /></Btn></WriteAction>
            <WriteAction><Btn size="icon" title={t("staff.setANewPassword")} aria-label={t("staff.resetPassword")} onClick={() => setResetFor(s)}><KeyRound size={15} aria-hidden="true" /></Btn></WriteAction>
            <WriteAction><Btn size="icon" title={t("staff.signOutOfEveryDevice")} aria-label={t("staff.signOutEverywhere")} onClick={() => onLogout(s)}><LogOut size={15} aria-hidden="true" /></Btn></WriteAction>
            <WriteAction><Btn size="sm" onClick={() => toggleActive(s)}>{s.is_active ? t("staffV2.disable") : t("staffV2.enable")}</Btn></WriteAction>
            <WriteAction><Btn size="icon" tone="danger" title={t("staff.delete")} aria-label={t("staff.delete")} onClick={() => onDelete(s)}><Trash2 size={15} aria-hidden="true" /></Btn></WriteAction>
          </>
        )}
        {s.id === me?.id && me?.is_superuser && (
          <WriteAction><Btn size="sm" title={t("staff.editYourNamePhone")} onClick={() => setEditing(s)}><Pencil size={14} aria-hidden="true" /> {t("staff.editMe")}</Btn></WriteAction>
        )}
      </div>
    ) },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <SearchInput label={t("staff.searchNamePhoneOrRole")} className="w-full max-w-80" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="text-[13px] tabular-nums text-ui-ink-muted" aria-live="polite">
          {t("staffV2.counts", { count: data?.count ?? 0, superusers: t("staffV2.superusers", { count: data?.superusers ?? 0 }) })}
        </span>
        {canManage && (
          <WriteAction><Btn tone="primary" className="ms-auto" onClick={() => setEditing("new")} data-action="add-staff">
            <Plus size={16} aria-hidden="true" /> {t("staff.addStaffUser")}
          </Btn></WriteAction>
        )}
      </div>
      <Alert message={error} />
      {notice && <Status>{notice}</Status>}

      <Table caption={t("staff.staffUsers")} columns={columns} rows={isLoading ? [] : rows} rowKey={(s) => s.id} stickyHeader
        empty={isLoading ? t("staff.loadingStaff") : <EmptyState icon={<Users size={20} />} title={t("staff.noStaffUsersMatch")} />} />
      {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} />}

      {editing && (
        <StaffEditorDialog member={editing === "new" ? null : editing} isSelf={editing !== "new" && editing.id === me?.id}
          onClose={() => setEditing(null)} onSaved={(msg) => { setEditing(null); setNotice(msg); }} />
      )}
      {resetFor && (
        <ResetPasswordDialog member={resetFor} onClose={() => setResetFor(null)}
          onDone={() => { setResetFor(null); setNotice(t("staff.passwordChangedTheUserWas")); }} />
      )}
    </>
  );
}

/* ═══ Roles ═══════════════════════════════════════════════════════════════ */
function RolesPanel() {
  const { page, setPage, rolesPage, isLoading, roles, catalog, selectedId, setSelectedId, isSuper, selected } = useRolesList();

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(240px,300px)_1fr]">
      <Card className="flex flex-col gap-3 p-4">
        <CardTitle actions={isSuper ? <WriteAction><Btn size="sm" tone="primary" onClick={() => setSelectedId("new")} data-action="new-role"><Plus size={14} aria-hidden="true" /> {t("staff.newRole")}</Btn></WriteAction> : undefined}>
          {t("staff.roles")}
        </CardTitle>
        {isLoading && <Muted>{t("staff.loading")}</Muted>}
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label={t("staff.roles")}>
          {roles.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setSelectedId(r.id)} aria-current={selectedId === r.id} data-role={r.id}
                className={cn("flex w-full flex-col gap-0.5 rounded-xl border px-3 py-2.5 text-start", FOCUS,
                  selectedId === r.id ? "border-ui-primary-ink/50 bg-ui-tint-primary" : "border-ui-line hover:bg-ui-sunken")}>
                <span className="flex items-center gap-2 text-[13.5px] font-semibold text-ui-ink">
                  <span className="min-w-0 flex-1 truncate">{roleLabel(r.name)}</span>
                  <Chip tone={r.is_builtin ? "neutral" : "primary"}>{r.is_builtin ? t("staffV2.builtIn") : t("staffV2.custom")}</Chip>
                </span>
                <span className="text-xs tabular-nums text-ui-ink-muted">
                  {t("staffV2.roleMeta", { perms: r.permissions.length, users: t("staffV2.roleUsers", { count: r.user_count }) })}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {rolesPage && <TablePager page={rolesPage.page ?? page} total={rolesPage.count} onChange={setPage} />}
      </Card>
      {selectedId === null
        ? <Card className="p-4"><EmptyState icon={<ShieldCheck size={20} />} title={isSuper ? t("staffV2.selectRoleOrNew") : t("staffV2.selectRole")} /></Card>
        : <RoleEditor key={String(selectedId)} role={selected} catalog={catalog} canEdit={isSuper} onSelect={setSelectedId} />}
    </div>
  );
}

function RoleEditor({ role, catalog, canEdit, onSelect }: { role: Role | null; catalog: CatalogApp[]; canEdit: boolean; onSelect: (id: number | null) => void }) {
  const { name, setName, perms, setPerms, error, saved, readOnly, dirty, save, onDuplicate, onDelete, busy } = useRoleEditor({
    role, canEdit, onSelect,
    usersList: (users) => <ul className="mt-1.5 mb-0 ps-5">{users.map((u) => <li key={u.id}>{u.full_name || u.phone_number}</li>)}</ul>,
  });

  return (
    <InspectorPanel title={role ? roleLabel(role.name) : t("staff.newRole")} actions={<>
      {role && canEdit && <WriteAction><Btn size="sm" onClick={onDuplicate} title={t("staff.copyIntoANewEditable")}><Copy size={14} aria-hidden="true" /> {t("staff.duplicate")}</Btn></WriteAction>}
      {role && canEdit && !role.is_builtin && <WriteAction><Btn size="sm" tone="danger" onClick={onDelete}><Trash2 size={14} aria-hidden="true" /> {t("staff.delete")}</Btn></WriteAction>}
      {!readOnly && (
        <WriteAction><Btn size="sm" tone="primary" disabled={busy || !dirty} onClick={save}>
          {busy ? t("staffV2.saving") : role ? t("staffV2.saveRole") : t("staffV2.createRole")}
        </Btn></WriteAction>
      )}
    </>}>
      <Alert message={error} />
      {saved && <Status>{t("staff.roleSavedChangesApplyTo")}</Status>}
      {role?.is_builtin && (
        <Notice tone="warn">{t("staff.builtInRoleDefinedIn")}{canEdit && ` ${t("staffV2.duplicateHint")}`}</Notice>
      )}
      {!readOnly && (
        <Field label={t("staff.roleName")}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("staff.eGModerator")} autoFocus={!role} />
        </Field>
      )}
      {role && ROLE_INFO[role.name] && <p className="m-0 text-[13px] text-ui-ink-soft">{ROLE_INFO[role.name]}</p>}
      {role && role.users.length > 0 && (
        <Muted>{t("staff.assignedTo")} {role.users.map((u) => u.full_name || u.phone_number).join(", ")}</Muted>
      )}
      <span className="text-xs tabular-nums text-ui-ink-muted">{t("staffV2.permissionsSelected", { count: perms.size })}</span>
      <PermissionGrid catalog={catalog} value={perms} onChange={readOnly ? undefined : setPerms} readOnly={readOnly} />
    </InspectorPanel>
  );
}
