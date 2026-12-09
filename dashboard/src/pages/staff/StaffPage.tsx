/**
 * Staff users, roles and permissions — everything Django admin offered for staff.
 * The server enforces every rule (dashboard_api/staff.py); this page only offers the actions.
 */
import { useState } from "react";
import {
  Copy, Eye, EyeOff, KeyRound, LogOut, Pencil, Plus, Search, ShieldAlert, ShieldCheck, Trash2, UserCog, Users, Wand2,
} from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Empty, ErrorBox, Field, Modal, Panel } from "@/components/lib/ui";
import { PermissionMatrix } from "@/components/staff/PermissionMatrix";
import { type CatalogApp, type Role, type StaffMember, useStaffMeQuery } from "@/services/staffApi";
import { Pager } from "@/components/lib/Pagination";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { t } from "@/i18n";
import { isolate } from "@/lib/money";
import {
  FIX_FIELDS_MSG, ROLE_INFO, fmt, generatePassword, useResetPassword, useRoleEditor, useRolesList, useStaffEditor, useStaffUsers,
} from "./useStaffPage";
import { StaffV2 } from "./v2/StaffV2";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";

export function StaffPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><Empty>{t("staff.loading")}</Empty></div>;
  if (version === "v2") return <StaffV2 />;
  return <StaffV1 />;
}

function StaffV1() {
  const [tab, setTab] = useState<"users" | "roles">("users");
  const { data: me } = useStaffMeQuery();
  return (
    <div>
      <TopBar title={t("staff.staffPermissions")} subtitle={t("staff.staffAccountsRolesAndFine")} />
      <div style={{ padding: 28 }}>
        <div role="tablist" style={{ display: "flex", gap: 6, marginBottom: 18 }}>
          <button role="tab" aria-selected={tab === "users"} className={tab === "users" ? "btn-primary" : "btn-secondary"} onClick={() => setTab("users")}>
            <Users size={13} /> {t("staff.staffUsers")}
          </button>
          <button role="tab" aria-selected={tab === "roles"} className={tab === "roles" ? "btn-primary" : "btn-secondary"} onClick={() => setTab("roles")}>
            <ShieldCheck size={13} /> {t("staff.rolesPermissions")}
          </button>
        </div>
        {me && !me.can_manage_staff && (
          <div style={{ display: "flex", gap: 10, padding: "10px 14px", borderRadius: 10, marginBottom: 16, background: "rgba(26,95,160,0.08)", border: "1px solid rgba(26,95,160,0.2)", fontSize: 12, color: "var(--text-300)" }}>
            <ShieldAlert size={14} style={{ color: "#3A8FE0", flexShrink: 0 }} /> {t("staff.youCanViewStaffAnd")}
          </div>
        )}
        {tab === "users" ? <UsersTab /> : <RolesTab />}
      </div>
    </div>
  );
}

/* ═══ Users ═══════════════════════════════════════════════════════════════ */
function UsersTab() {
  const {
    me, search, setSearch, page, setPage, data, isLoading, rows, editing, setEditing, resetFor, setResetFor,
    error, notice, setNotice, canManage, manageable, toggleActive, onLogout, onDelete,
  } = useStaffUsers();

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
        <div style={{ position: "relative", flex: "1 1 260px", maxWidth: 340 }}>
          <Search size={13} style={{ position: "absolute", insetInlineStart: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-500)" }} />
          <input className="ce-input" style={{ paddingInlineStart: 34 }} placeholder={t("staff.searchNamePhoneOrRole")} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <span style={{ fontSize: 12, color: "var(--text-500)" }}>{data?.count ?? 0} {t("staff.staff")}{" "}{data?.superusers ?? 0} {t("staff.superusers")}</span>
        {canManage && <WriteAction><button className="btn-primary" style={{ marginInlineStart: "auto" }} onClick={() => setEditing("new")}><Plus size={14} /> {t("staff.addStaffUser")}</button></WriteAction>}
      </div>
      <ErrorBox message={error} />
      {notice && <p role="status" style={{ fontSize: 12, color: "#34D399", marginBottom: 10 }}>{notice}</p>}

      <div className="ce-card" style={{ overflow: "hidden" }}>
        {isLoading && <Empty>{t("staff.loadingStaff")}</Empty>}
        {!isLoading && rows.length === 0 && <Empty>{t("staff.noStaffUsersMatch")}</Empty>}
        {rows.map((s) => (
          <div key={s.id} className="ce-row" style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, fontWeight: 700, color: "white", background: s.is_superuser ? "linear-gradient(135deg, #C99020, #A07010)" : "linear-gradient(135deg, #1A5FA0, #0E3D75)" }}>
              {(s.full_name || s.phone_number).charAt(0).toUpperCase()}
            </div>
            <div style={{ flex: "1 1 200px", minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-100)" }}>
                {s.full_name || <span style={{ color: "var(--text-500)", fontWeight: 400 }}>{t("staff.noName")}</span>}
                {s.id === me?.id && <span className="badge badge-gold" style={{ marginInlineStart: 8 }}>{t("staff.you")}</span>}
              </div>
              <div style={{ fontSize: 11, color: "var(--text-500)" }}>
                <span style={{ fontFamily: "monospace" }}>{isolate(s.phone_number)}</span> {t("staff.lastLogin")}{" "}
                <span style={{ whiteSpace: "nowrap" }}>{isolate(fmt(s.last_login))}</span>
              </div>
            </div>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", flex: "1 1 220px" }}>
              {s.is_superuser
                ? <span className="badge badge-gold" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><ShieldCheck size={10} /> {t("staff.superuserAllPermissions")}</span>
                : s.roles.length
                  ? s.roles.map((r) => <span key={r} className="badge badge-blue">{r}</span>)
                  : <span className="badge badge-dim">{t("staff.noRole")}</span>}
              {!s.is_superuser && s.direct_permissions.length > 0 && <span className="badge badge-dim" title={s.direct_permissions.join("\n")}>+{s.direct_permissions.length} {t("staff.extra")}</span>}
            </div>
            <span className={`badge ${s.is_active ? "badge-green" : "badge-red"}`}>{s.is_active ? "Active" : "Disabled"}</span>
            <div style={{ display: "flex", gap: 6 }}>
              {manageable(s) && (
                <>
                  <WriteAction><button className="btn-secondary" title={t("staff.edit")} aria-label={t("staff.edit")} onClick={() => setEditing(s)}><Pencil size={12} /></button></WriteAction>
                  <WriteAction><button className="btn-secondary" title={t("staff.setANewPassword")} aria-label={t("staff.resetPassword")} onClick={() => setResetFor(s)}><KeyRound size={12} /></button></WriteAction>
                  <WriteAction><button className="btn-secondary" title={t("staff.signOutOfEveryDevice")} aria-label={t("staff.signOutEverywhere")} onClick={() => onLogout(s)}><LogOut size={12} /></button></WriteAction>
                  <WriteAction><button className="btn-secondary" onClick={() => toggleActive(s)}>{s.is_active ? "Disable" : "Enable"}</button></WriteAction>
                  <WriteAction><button className="btn-danger" title={t("staff.delete")} aria-label={t("staff.delete")} onClick={() => onDelete(s)}><Trash2 size={12} /></button></WriteAction>
                </>
              )}
              {s.id === me?.id && me?.is_superuser && (
                <WriteAction><button className="btn-secondary" title={t("staff.editYourNamePhone")} onClick={() => setEditing(s)}><Pencil size={12} /> {t("staff.editMe")}</button></WriteAction>
              )}
            </div>
          </div>
        ))}
        {data && <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("staff.staffUsers2")} />}
      </div>

      {editing && <StaffEditor member={editing === "new" ? null : editing} isSelf={editing !== "new" && editing.id === me?.id} onClose={() => setEditing(null)} onSaved={(msg) => { setEditing(null); setNotice(msg); }} />}
      {resetFor && <ResetPasswordDialog member={resetFor} onClose={() => setResetFor(null)} onDone={() => { setResetFor(null); setNotice(t("staff.passwordChangedTheUserWas")); }} />}
    </>
  );
}

/* ── Create / edit staff ─────────────────────────────────────────────────── */
function StaffEditor({ member, isSelf, onClose, onSaved }: { member: StaffMember | null; isSelf: boolean; onClose: () => void; onSaved: (msg: string) => void }) {
  const {
    me, roles, catalog, fullName, phone, password, showPw, setShowPw, superuser, setSuperuser, active, setActive,
    selectedRoles, extra, showExtra, setShowExtra, errors, message, revalidateOnBlur, changeName, changePhone,
    changePassword, clearError, viaRoles, effective, grantable, save, toggleRole, changeExtra, busy,
  } = useStaffEditor({ member, isSelf, onSaved });

  const err = (k: string) => errors[k] && <span style={{ display: "block", fontSize: 11, color: "#FCA5A5", marginTop: 4 }}>{errors[k]}</span>;
  const sectionTitle = (t: string) => <div style={{ fontSize: 11, fontWeight: 700, color: "var(--blue-400)", textTransform: "uppercase", letterSpacing: 0.8, margin: "8px 0 2px" }}>{t}</div>;

  return (
    <Modal title={member ? `Edit ${member.full_name || member.phone_number}` : "Add staff user"} onClose={onClose} width={880}>
      {/* The generic "fix the fields" banner disappears as soon as every field error is resolved. */}
      <ErrorBox message={message === FIX_FIELDS_MSG && Object.keys(errors).length === 0 ? null : message} />
      <div style={{ display: "grid", gap: 12 }}>
        {sectionTitle("Account")}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
          <Field label={t("staff.fullName")}><input className="ce-input" value={fullName} onChange={(e) => changeName(e.target.value)} placeholder={t("staff.eGMonaAli")} autoFocus aria-invalid={!!errors.full_name} />{err("full_name")}</Field>
          <Field label={t("staff.phoneNumberLogin")}><input className="ce-input" dir="ltr" inputMode="tel" value={phone} onChange={(e) => changePhone(e.target.value)} onBlur={() => phone && revalidateOnBlur("phone_number", phone)} placeholder="01XXXXXXXXX" aria-invalid={!!errors.phone_number} />{err("phone_number")}</Field>
          {!member && (
            <Field label={t("staff.password")} group>
              {/* Same width as the other inputs: the show / generate / copy controls sit inside the field. */}
              <div style={{ position: "relative" }}>
                <input className="ce-input" type={showPw ? "text" : "password"} value={password} onChange={(e) => changePassword(e.target.value)}
                  onBlur={() => password && revalidateOnBlur("password", password)}
                  placeholder={t("staff.min8CharsNotOnly")} style={{ width: "100%", paddingInlineEnd: password ? 92 : 64 }} aria-label={t("staff.password")} aria-invalid={!!errors.password} autoComplete="new-password" />
                <div style={{ position: "absolute", insetInlineEnd: 6, top: "50%", transform: "translateY(-50%)", display: "flex", gap: 2 }}>
                  <button type="button" className="ce-icon-btn" onClick={() => setShowPw(!showPw)} aria-label={showPw ? "Hide password" : "Show password"} title={showPw ? "Hide" : "Show"}>
                    {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                  <button type="button" className="ce-icon-btn" title={t("staff.generateAStrongPassword")} aria-label={t("staff.generateAStrongPassword")} onClick={() => { changePassword(generatePassword()); setShowPw(true); }}>
                    <Wand2 size={14} />
                  </button>
                  {password && (
                    <button type="button" className="ce-icon-btn" title={t("staff.copy")} aria-label={t("staff.copyPassword")} onClick={() => navigator.clipboard?.writeText(password)}>
                      <Copy size={14} />
                    </button>
                  )}
                </div>
              </div>
              {err("password")}
            </Field>
          )}
        </div>

        {isSelf ? (
          <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("staff.youCanChangeYourOwn")}</p>
        ) : (
          <>
            <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-100)", cursor: "pointer" }}>
                <input type="checkbox" checked={active} onChange={(e) => { setActive(e.target.checked); clearError("is_active"); }} style={{ accentColor: "#3A8FE0", width: 15, height: 15 }} /> {t("staff.activeCanLogIn")}
              </label>
              {me?.is_superuser && (
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-100)", cursor: "pointer" }}>
                  <input type="checkbox" checked={superuser} onChange={(e) => { setSuperuser(e.target.checked); clearError("is_superuser", "roles", "permissions"); }} style={{ accentColor: "#C99020", width: 15, height: 15 }} />
                  <span><b style={{ color: "#E8BB38" }}>{t("staff.superuser")}</b> {t("staff.everyPermissionIncludingManagingStaff")}</span>
                </label>
              )}
            </div>
            {errors.is_superuser && err("is_superuser")}{errors.is_active && err("is_active")}

            {!superuser && (
              <>
                {sectionTitle("Roles")}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))", gap: 8 }}>
                  {roles.map((r) => {
                    const on = selectedRoles.has(r.name);
                    const allowed = on || grantable(r.permissions);
                    return (
                      <label key={r.id} title={allowed ? undefined : "You can't grant a role with permissions you don't have."}
                        style={{ display: "flex", gap: 10, padding: "10px 12px", borderRadius: 10, cursor: allowed ? "pointer" : "not-allowed", opacity: allowed ? 1 : 0.5, border: `1px solid ${on ? "var(--blue-400)" : "var(--border-dim)"}`, background: on ? "rgba(58,143,224,0.08)" : "transparent" }}>
                        <input type="checkbox" checked={on} disabled={!allowed} style={{ accentColor: "#3A8FE0", marginTop: 2 }}
                          onChange={() => toggleRole(r)} />
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--text-100)" }}>{r.name}{!r.is_builtin && <span className="badge badge-dim" style={{ marginInlineStart: 6 }}>{t("staff.custom")}</span>}</span>
                          <span style={{ display: "block", fontSize: 11, color: "var(--text-500)", marginTop: 2 }}>{ROLE_INFO[r.name] ?? `${r.permissions.length} permissions`}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                {err("roles")}

                <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
                  {sectionTitle("Extra permissions")}
                  <span style={{ fontSize: 11, color: "var(--text-500)" }}>{effective.size} {t("staff.effectivePermissions")}{viaRoles.size} {t("staff.fromRoles")}{" "}{[...extra].filter((p) => !viaRoles.has(p)).length} {t("staff.extra2")}</span>
                  <button type="button" className="btn-secondary" style={{ marginInlineStart: "auto", fontSize: 11 }} onClick={() => setShowExtra(!showExtra)}>
                    {showExtra ? "Hide" : "Customize permissions"}
                  </button>
                </div>
                {showExtra && (
                  <>
                    <p style={{ fontSize: 11, color: "var(--text-500)", marginTop: -4 }}>{t("staff.lockedBoxesComeFromThe")}</p>
                    <PermissionMatrix catalog={catalog} value={extra} onChange={changeExtra} inherited={viaRoles} />
                  </>
                )}
                {err("permissions")}
              </>
            )}
          </>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
          <button className="btn-secondary" onClick={onClose} disabled={busy}>{t("staff.cancel")}</button>
          <WriteAction><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : member ? "Save changes" : <><UserCog size={13} /> {t("staff.createStaffUser")}</>}</button></WriteAction>
        </div>
      </div>
    </Modal>
  );
}

function ResetPasswordDialog({ member, onClose, onDone }: { member: StaffMember; onClose: () => void; onDone: () => void }) {
  const readOnly = useReadOnly();
  const { pw, setPw, show, setShow, error, save, isLoading } = useResetPassword({ member, onDone });
  return (
    <Modal title={`New password for ${member.full_name || member.phone_number}`} onClose={onClose} width={480}>
      <ErrorBox message={error} />
      <div style={{ display: "flex", gap: 6 }}>
        <div style={{ position: "relative", flex: 1 }}>
          <input className="ce-input" autoFocus type={show ? "text" : "password"} value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !readOnly && save()} placeholder={t("staff.newPassword")} aria-label={t("staff.newPassword")} style={{ paddingInlineEnd: 36 }} />
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} style={{ position: "absolute", insetInlineEnd: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--text-500)", cursor: "pointer", display: "flex" }}>{show ? <EyeOff size={14} /> : <Eye size={14} />}</button>
        </div>
        <button type="button" className="btn-secondary" onClick={() => { setPw(generatePassword()); setShow(true); }}><Wand2 size={13} /> {t("staff.generate")}</button>
        {pw && <button type="button" className="btn-secondary" aria-label={t("staff.copyPassword")} onClick={() => navigator.clipboard?.writeText(pw)}><Copy size={13} /></button>}
      </div>
      <p style={{ fontSize: 11, color: "var(--text-500)", marginTop: 8 }}>{t("staff.theyWillBeSignedOut")}</p>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
        <button className="btn-secondary" onClick={onClose}>{t("staff.cancel")}</button>
        <WriteAction><button className="btn-primary" disabled={isLoading} onClick={save}><KeyRound size={13} /> {isLoading ? "Saving…" : "Set password"}</button></WriteAction>
      </div>
    </Modal>
  );
}

/* ═══ Roles ═══════════════════════════════════════════════════════════════ */
function RolesTab() {
  const { page, setPage, rolesPage, isLoading, roles, catalog, selectedId, setSelectedId, isSuper, selected } = useRolesList();

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(240px, 300px) 1fr", gap: 16, alignItems: "start" }}>
      <Panel title={t("staff.roles")} actions={isSuper ? <WriteAction><button className="btn-primary" onClick={() => setSelectedId("new")}><Plus size={13} /> {t("staff.newRole")}</button></WriteAction> : undefined}>
        {isLoading && <Empty>{t("staff.loading")}</Empty>}
        <div style={{ display: "grid", gap: 6 }}>
          {roles.map((r) => (
            <button key={r.id} onClick={() => setSelectedId(r.id)} aria-current={selectedId === r.id}
              style={{ textAlign: "start", padding: "10px 12px", borderRadius: 10, cursor: "pointer", border: `1px solid ${selectedId === r.id ? "var(--blue-400)" : "var(--border-dim)"}`, background: selectedId === r.id ? "rgba(58,143,224,0.08)" : "transparent", color: "var(--text-100)" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                {r.name}
                <span className={`badge ${r.is_builtin ? "badge-dim" : "badge-blue"}`} style={{ marginInlineStart: "auto" }}>{r.is_builtin ? "built-in" : "custom"}</span>
              </span>
              <span style={{ display: "block", fontSize: 11, color: "var(--text-500)", marginTop: 3 }}>
                {r.permissions.length} {t("staff.permissions")}{" "}{r.user_count} {r.user_count === 1 ? "user" : "users"}
              </span>
            </button>
          ))}
        </div>
        {rolesPage && <Pager page={rolesPage.page ?? page} total={rolesPage.count} onChange={setPage} label={t("staff.roles2")} />}
      </Panel>
      {selectedId === null
        ? <Panel><Empty>{t("staff.selectARoleToSee")}{isSuper ? ", or create a new one" : ""}.</Empty></Panel>
        : <RoleEditor key={String(selectedId)} role={selected} catalog={catalog} canEdit={isSuper} onSelect={setSelectedId} />}
    </div>
  );
}

function RoleEditor({ role, catalog, canEdit, onSelect }: { role: Role | null; catalog: CatalogApp[]; canEdit: boolean; onSelect: (id: number | null) => void }) {
  const { name, setName, perms, setPerms, error, saved, readOnly, dirty, save, onDuplicate, onDelete, busy } = useRoleEditor({
    role, canEdit, onSelect,
    usersList: (users) => <ul style={{ margin: "6px 0 0", paddingInlineStart: 18 }}>{users.map((u) => <li key={u.id}>{u.full_name || u.phone_number}</li>)}</ul>,
  });

  return (
    <Panel
      title={role ? role.name : "New role"}
      actions={<>
        {role && canEdit && <WriteAction><button className="btn-secondary" onClick={onDuplicate} title={t("staff.copyIntoANewEditable")}><Copy size={13} /> {t("staff.duplicate")}</button></WriteAction>}
        {role && canEdit && !role.is_builtin && <WriteAction><button className="btn-danger" onClick={onDelete}><Trash2 size={13} /> {t("staff.delete")}</button></WriteAction>}
        {!readOnly && <WriteAction><button className="btn-primary" disabled={busy || !dirty} onClick={save}>{busy ? "Saving…" : role ? "Save role" : "Create role"}</button></WriteAction>}
      </>}
    >
      <ErrorBox message={error} />
      {saved && <p role="status" style={{ fontSize: 12, color: "#34D399", marginBottom: 8 }}>{t("staff.roleSavedChangesApplyTo")}</p>}
      {role?.is_builtin && (
        <p style={{ fontSize: 12, color: "#FCD34D", marginBottom: 12, lineHeight: 1.6 }}>
          {t("staff.builtInRoleDefinedIn")}
          {canEdit && " Use “Duplicate” to create an editable copy, then assign that to staff."}
        </p>
      )}
      {!readOnly && <Field label={t("staff.roleName")}><input className="ce-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("staff.eGModerator")} style={{ marginBottom: 12 }} autoFocus={!role} /></Field>}
      {role && ROLE_INFO[role.name] && <p style={{ fontSize: 12, color: "var(--text-300)", marginBottom: 10 }}>{ROLE_INFO[role.name]}</p>}
      {role && role.users.length > 0 && (
        <p style={{ fontSize: 12, color: "var(--text-500)", marginBottom: 10 }}>
          {t("staff.assignedTo")}{" "}{role.users.map((u) => u.full_name || u.phone_number).join(", ")}
        </p>
      )}
      <div style={{ fontSize: 11, color: "var(--text-500)", marginBottom: 8 }}>{perms.size} {t("staff.permissionsSelected")}</div>
      <PermissionMatrix catalog={catalog} value={perms} onChange={readOnly ? undefined : setPerms} readOnly={readOnly} />
    </Panel>
  );
}
