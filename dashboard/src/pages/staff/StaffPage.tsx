/**
 * Staff users, roles and permissions — everything Django admin offered for staff.
 * The server enforces every rule (dashboard_api/staff.py); this page only offers the actions.
 */
import { useMemo, useState } from "react";
import {
  Copy, Eye, EyeOff, KeyRound, LogOut, Pencil, Plus, Search, ShieldAlert, ShieldCheck, Trash2, UserCog, Users, Wand2,
} from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Empty, ErrorBox, Field, Modal, Panel } from "@/components/lib/ui";
import { PermissionMatrix } from "@/components/staff/PermissionMatrix";
import { useConfirm } from "@/lib/confirm";
import { apiErrorMessage } from "@/services/libraryApi";
import {
  type CatalogApp, type Role, type StaffMember, type StaffWrite,
  useCreateRoleMutation, useCreateStaffMutation, useDeleteRoleMutation, useDeleteStaffMutation, useDuplicateRoleMutation,
  useListRolesQuery, useListRolesPageQuery, useListStaffQuery, useLogoutStaffMutation, usePermissionCatalogQuery, useStaffMeQuery,
  useUpdateRoleMutation, useUpdateStaffMutation,
} from "@/services/staffApi";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import { normalizePhone, validateStaffField, type StaffField } from "@/lib/staffValidation";
import { t } from "@/i18n";

const ROLE_INFO: Record<string, string> = {
  Administrator: "Everything except managing staff accounts.",
  "Content Manager": "All courses, library content and question bank.",
  Teacher: "Creates and edits own library content; can reuse others' content.",
  "Student Affairs": "Approvals, student data and identity documents.",
  Sales: "Orders, payments and course licenses.",
};

type FieldErrors = Record<string, string>;
function fieldErrors(e: unknown): { fields: FieldErrors; message: string | null } {
  const data = (e as { data?: unknown }).data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const fields: FieldErrors = {};
    let detail: string | null = null;
    Object.entries(data as Record<string, unknown>).forEach(([k, v]) => {
      const msg = Array.isArray(v) ? String(v[0]) : String(v);
      if (k === "detail" || k === "non_field_errors") detail = msg; else fields[k] = msg;
    });
    return { fields, message: detail ?? (Object.keys(fields).length ? FIX_FIELDS_MSG : null) };
  }
  return { fields: {}, message: apiErrorMessage(e) };
}

function generatePassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%*";
  const bytes = crypto.getRandomValues(new Uint32Array(14));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

const FIX_FIELDS_MSG = "Please fix the highlighted fields.";

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "Never");

export function StaffPage() {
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
  const { data: me } = useStaffMeQuery();
  const [search, setSearch] = useState("");
  const [page, setPage] = usePage(search.trim());
  const { data, isLoading } = useListStaffQuery({ page, search: search.trim() || undefined });
  const rows = data?.results ?? [];
  const [update] = useUpdateStaffMutation();
  const [remove] = useDeleteStaffMutation();
  const [logoutAll] = useLogoutStaffMutation();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<StaffMember | "new" | null>(null);
  const [resetFor, setResetFor] = useState<StaffMember | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canManage = !!me?.can_manage_staff;
  const manageable = (s: StaffMember) => canManage && s.id !== me?.id && (me?.is_superuser || !s.is_superuser);

  async function run(p: Promise<unknown>, ok?: string) {
    setError(null); setNotice(null);
    try { await p; if (ok) setNotice(ok); } catch (e) { setError(fieldErrors(e).message ?? apiErrorMessage(e)); }
  }

  async function toggleActive(s: StaffMember) {
    const disabling = s.is_active;
    if (!(await confirm({
      title: `${disabling ? "Disable" : "Enable"} ${s.full_name || s.phone_number}?`,
      message: disabling ? "They are signed out everywhere and can't log in until re-enabled." : "They will be able to log in again.",
      tone: disabling ? "danger" : "primary", confirmLabel: disabling ? "Disable" : "Enable",
    }))) return;
    run(update({ id: s.id, is_active: !s.is_active }).unwrap());
  }

  async function onLogout(s: StaffMember) {
    if (!(await confirm({ title: `Sign ${s.full_name || s.phone_number} out of every device?`, message: t("staff.theyWillNeedToLog"), confirmLabel: t("staff.signOutEverywhere") }))) return;
    run(logoutAll(s.id).unwrap(), "Signed out of all devices.");
  }

  async function onDelete(s: StaffMember) {
    if (!(await confirm({
      title: `Delete ${s.full_name || s.phone_number}?`,
      message: t("staff.theAccountIsRemovedPermanently"),
      tone: "danger", confirmLabel: t("staff.deleteAccount"),
    }))) return;
    run(remove(s.id).unwrap());
  }

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
        <div style={{ position: "relative", flex: "1 1 260px", maxWidth: 340 }}>
          <Search size={13} style={{ position: "absolute", insetInlineStart: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-500)" }} />
          <input className="ce-input" style={{ paddingInlineStart: 34 }} placeholder={t("staff.searchNamePhoneOrRole")} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <span style={{ fontSize: 12, color: "var(--text-500)" }}>{data?.count ?? 0} {t("staff.staff")}{" "}{data?.superusers ?? 0} {t("staff.superusers")}</span>
        {canManage && <button className="btn-primary" style={{ marginInlineStart: "auto" }} onClick={() => setEditing("new")}><Plus size={14} /> {t("staff.addStaffUser")}</button>}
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
              <div style={{ fontSize: 11, color: "var(--text-500)", fontFamily: "monospace" }}>{s.phone_number} {t("staff.lastLogin")}{" "}{fmt(s.last_login)}</div>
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
                  <button className="btn-secondary" title={t("staff.edit")} aria-label={t("staff.edit")} onClick={() => setEditing(s)}><Pencil size={12} /></button>
                  <button className="btn-secondary" title={t("staff.setANewPassword")} aria-label={t("staff.resetPassword")} onClick={() => setResetFor(s)}><KeyRound size={12} /></button>
                  <button className="btn-secondary" title={t("staff.signOutOfEveryDevice")} aria-label={t("staff.signOutEverywhere")} onClick={() => onLogout(s)}><LogOut size={12} /></button>
                  <button className="btn-secondary" onClick={() => toggleActive(s)}>{s.is_active ? "Disable" : "Enable"}</button>
                  <button className="btn-danger" title={t("staff.delete")} aria-label={t("staff.delete")} onClick={() => onDelete(s)}><Trash2 size={12} /></button>
                </>
              )}
              {s.id === me?.id && me?.is_superuser && (
                <button className="btn-secondary" title={t("staff.editYourNamePhone")} onClick={() => setEditing(s)}><Pencil size={12} /> {t("staff.editMe")}</button>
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
  const { data: me } = useStaffMeQuery();
  const { data: roles = [] } = useListRolesQuery();
  const { data: catalog = [] } = usePermissionCatalogQuery();
  const [create, c] = useCreateStaffMutation();
  const [update, u] = useUpdateStaffMutation();

  const [fullName, setFullName] = useState(member?.full_name ?? "");
  const [phone, setPhone] = useState(member?.phone_number ?? "");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [superuser, setSuperuser] = useState(member?.is_superuser ?? false);
  const [active, setActive] = useState(member?.is_active ?? true);
  const [selectedRoles, setSelectedRoles] = useState<Set<string>>(new Set(member?.roles ?? []));
  const [extra, setExtra] = useState<Set<string>>(new Set(member?.direct_permissions ?? []));
  const [showExtra, setShowExtra] = useState((member?.direct_permissions.length ?? 0) > 0);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const creating = !member;

  /** Re-validate one field as it changes so messages never go stale: a fixed field clears its
   *  error (including a server error for that field) immediately, a newly broken one shows once
   *  the user has tried to save or the field was already flagged. */
  function revalidate(field: string, value: string) {
    setErrors((prev) => {
      const flagged = field in prev;
      if (!flagged && !submitted) return prev;
      const next = { ...prev };
      const problem = field === "full_name" || field === "phone_number" || field === "password"
        ? validateStaffField(field, value, { creating })
        : null;
      if (problem) next[field] = problem; else delete next[field];
      return next;
    });
  }
  /** Leaving a non-empty field that is invalid flags it right away (no need to press Save first). */
  function revalidateOnBlur(field: StaffField, value: string) {
    const problem = validateStaffField(field, value, { creating });
    setErrors((prev) => {
      const next = { ...prev };
      if (problem) next[field] = problem; else delete next[field];
      return next;
    });
  }
  const changeName = (v: string) => { setFullName(v); revalidate("full_name", v); };
  const changePhone = (v: string) => { setPhone(v); revalidate("phone_number", v); };
  const changePassword = (v: string) => { setPassword(v); revalidate("password", v); };
  /** Permission/role/status edits clear the matching server error (it no longer applies). */
  const clearError = (...fields: string[]) => setErrors((prev) => {
    if (!fields.some((f) => f in prev)) return prev;
    const next = { ...prev };
    fields.forEach((f) => delete next[f]);
    return next;
  });

  const viaRoles = useMemo(() => new Set(roles.filter((r) => selectedRoles.has(r.name)).flatMap((r) => r.permissions)), [roles, selectedRoles]);
  const effective = new Set([...viaRoles, ...extra]);
  // Non-superuser managers may only grant what they hold (server enforces this too).
  const grantable = (codes: string[]) => me?.is_superuser || codes.every((c) => me?.permissions.includes(c));

  async function save() {
    setSubmitted(true);
    setMessage(null);
    const local: FieldErrors = {};
    const values: Record<StaffField, string> = { full_name: fullName, phone_number: phone, password };
    (Object.keys(values) as StaffField[]).forEach((f) => {
      const problem = validateStaffField(f, values[f], { creating });
      if (problem) local[f] = problem;
    });
    setErrors(local);
    if (Object.keys(local).length) { setMessage(FIX_FIELDS_MSG); return; }

    const body: StaffWrite = { full_name: fullName.trim(), phone_number: normalizePhone(phone) };
    if (!isSelf) {
      body.roles = superuser ? [] : [...selectedRoles];
      body.permissions = superuser ? [] : [...extra].filter((p) => !viaRoles.has(p));
      body.is_active = active;
      if (me?.is_superuser) body.is_superuser = superuser;
    }
    if (!member) body.password = password;
    try {
      if (member) await update({ id: member.id, ...body }).unwrap();
      else await create(body).unwrap();
      onSaved(member ? "Staff user updated." : "Staff user created. Share the password with them securely — they can change it after logging in.");
    } catch (e) {
      const { fields, message: m } = fieldErrors(e);
      setErrors(fields); setMessage(m);
    }
  }

  const err = (k: string) => errors[k] && <span style={{ display: "block", fontSize: 11, color: "#FCA5A5", marginTop: 4 }}>{errors[k]}</span>;
  const busy = c.isLoading || u.isLoading;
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
                          onChange={() => { clearError("roles", "permissions"); setSelectedRoles((prev) => { const n = new Set(prev); if (n.has(r.name)) n.delete(r.name); else n.add(r.name); return n; }); }} />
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
                    <PermissionMatrix catalog={catalog} value={extra} onChange={(next) => {
                      const added = [...next].filter((p) => !extra.has(p));
                      if (!grantable(added)) { setMessage(t("staff.youCanTGrantPermissions")); return; }
                      setExtra(next);
                      clearError("permissions");
                    }} inherited={viaRoles} />
                  </>
                )}
                {err("permissions")}
              </>
            )}
          </>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
          <button className="btn-secondary" onClick={onClose} disabled={busy}>{t("staff.cancel")}</button>
          <button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : member ? "Save changes" : <><UserCog size={13} /> {t("staff.createStaffUser")}</>}</button>
        </div>
      </div>
    </Modal>
  );
}

function ResetPasswordDialog({ member, onClose, onDone }: { member: StaffMember; onClose: () => void; onDone: () => void }) {
  const [update, { isLoading }] = useUpdateStaffMutation();
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setError(null);
    if (pw.length < 8) { setError(t("staff.atLeast8Characters")); return; }
    try { await update({ id: member.id, password: pw }).unwrap(); onDone(); }
    catch (e) { const { fields, message } = fieldErrors(e); setError(fields.password ?? message); }
  }
  return (
    <Modal title={`New password for ${member.full_name || member.phone_number}`} onClose={onClose} width={480}>
      <ErrorBox message={error} />
      <div style={{ display: "flex", gap: 6 }}>
        <div style={{ position: "relative", flex: 1 }}>
          <input className="ce-input" autoFocus type={show ? "text" : "password"} value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} placeholder={t("staff.newPassword")} aria-label={t("staff.newPassword")} style={{ paddingInlineEnd: 36 }} />
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} style={{ position: "absolute", insetInlineEnd: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--text-500)", cursor: "pointer", display: "flex" }}>{show ? <EyeOff size={14} /> : <Eye size={14} />}</button>
        </div>
        <button type="button" className="btn-secondary" onClick={() => { setPw(generatePassword()); setShow(true); }}><Wand2 size={13} /> {t("staff.generate")}</button>
        {pw && <button type="button" className="btn-secondary" aria-label={t("staff.copyPassword")} onClick={() => navigator.clipboard?.writeText(pw)}><Copy size={13} /></button>}
      </div>
      <p style={{ fontSize: 11, color: "var(--text-500)", marginTop: 8 }}>{t("staff.theyWillBeSignedOut")}</p>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
        <button className="btn-secondary" onClick={onClose}>{t("staff.cancel")}</button>
        <button className="btn-primary" disabled={isLoading} onClick={save}><KeyRound size={13} /> {isLoading ? "Saving…" : "Set password"}</button>
      </div>
    </Modal>
  );
}

/* ═══ Roles ═══════════════════════════════════════════════════════════════ */
function RolesTab() {
  const { data: me } = useStaffMeQuery();
  const [page, setPage] = usePage();
  const { data: rolesPage, isLoading } = useListRolesPageQuery({ page });
  const roles = rolesPage?.results ?? [];
  const { data: catalog = [] } = usePermissionCatalogQuery();
  const [selectedId, setSelectedId] = useState<number | "new" | null>(null);
  const isSuper = !!me?.is_superuser;
  // The selected role may live on another page (e.g. just created/duplicated) — look it up in the full list.
  const { data: allRoles = [] } = useListRolesQuery();
  const selected = selectedId === "new" ? null : (roles.find((r) => r.id === selectedId) ?? allRoles.find((r) => r.id === selectedId) ?? null);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(240px, 300px) 1fr", gap: 16, alignItems: "start" }}>
      <Panel title={t("staff.roles")} actions={isSuper ? <button className="btn-primary" onClick={() => setSelectedId("new")}><Plus size={13} /> {t("staff.newRole")}</button> : undefined}>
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
  const [create, c] = useCreateRoleMutation();
  const [update, u] = useUpdateRoleMutation();
  const [remove] = useDeleteRoleMutation();
  const [duplicate] = useDuplicateRoleMutation();
  const confirm = useConfirm();
  const [name, setName] = useState(role?.name ?? "");
  const [perms, setPerms] = useState<Set<string>>(new Set(role?.permissions ?? []));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const readOnly = !canEdit || !!role?.is_builtin;
  const dirty = !role || name !== role.name || perms.size !== role.permissions.length || role.permissions.some((p) => !perms.has(p));

  async function save() {
    setError(null); setSaved(false);
    if (!name.trim()) { setError(t("staff.giveTheRoleAName")); return; }
    try {
      if (role) await update({ id: role.id, name: name.trim(), permissions: [...perms] }).unwrap();
      else { const r = await create({ name: name.trim(), permissions: [...perms] }).unwrap(); onSelect(r.id); }
      setSaved(true);
    } catch (e) { setError(fieldErrors(e).fields.name ?? fieldErrors(e).message); }
  }

  async function onDuplicate() {
    if (!role) return;
    try { const r = await duplicate(role.id).unwrap(); onSelect(r.id); } catch (e) { setError(apiErrorMessage(e)); }
  }

  async function onDelete() {
    if (!role) return;
    const ok = await confirm({
      title: `Delete the role “${role.name}”?`,
      message: role.user_count ? <>{t("staff.theseStaffUsersLoseThe")}<ul style={{ margin: "6px 0 0", paddingInlineStart: 18 }}>{role.users.map((u) => <li key={u.id}>{u.full_name || u.phone_number}</li>)}</ul></> : "No staff user has this role.",
      tone: "danger", confirmLabel: t("staff.deleteRole"),
    });
    if (!ok) return;
    try { await remove(role.id).unwrap(); onSelect(null); } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <Panel
      title={role ? role.name : "New role"}
      actions={<>
        {role && canEdit && <button className="btn-secondary" onClick={onDuplicate} title={t("staff.copyIntoANewEditable")}><Copy size={13} /> {t("staff.duplicate")}</button>}
        {role && canEdit && !role.is_builtin && <button className="btn-danger" onClick={onDelete}><Trash2 size={13} /> {t("staff.delete")}</button>}
        {!readOnly && <button className="btn-primary" disabled={c.isLoading || u.isLoading || !dirty} onClick={save}>{c.isLoading || u.isLoading ? "Saving…" : role ? "Save role" : "Create role"}</button>}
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
