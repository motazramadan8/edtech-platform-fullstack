/**
 * The staff page's calls, guards and form state: who may be edited, what a save sends, the confirms before
 * disabling, signing out or deleting, and the role editor. Shared by the current and the redesigned staff screens;
 * moved here unchanged from StaffPage.tsx. The server enforces every rule (dashboard_api/staff.py).
 */
import { useMemo, useState, type ReactNode } from "react";
import { useConfirm } from "@/lib/confirm";
import { formatDate } from "@/lib/dates";
import { usePage } from "@/lib/pagination";
import { normalizePhone, validateStaffField, type StaffField } from "@/lib/staffValidation";
import { apiErrorMessage } from "@/services/libraryApi";
import {
  type Role, type StaffMember, type StaffWrite,
  useCreateRoleMutation, useCreateStaffMutation, useDeleteRoleMutation, useDeleteStaffMutation, useDuplicateRoleMutation,
  useListRolesQuery, useListRolesPageQuery, useListStaffQuery, useLogoutStaffMutation, usePermissionCatalogQuery, useStaffMeQuery,
  useUpdateRoleMutation, useUpdateStaffMutation,
} from "@/services/staffApi";
import { t } from "@/i18n";

/** Keyed by the seeded role names (server data); the descriptions follow the dashboard language. */
export const ROLE_INFO: Record<string, string> = {
  Administrator: t("staff.roleInfo.administrator"),
  "Content Manager": t("staff.roleInfo.contentManager"),
  Teacher: t("staff.roleInfo.teacher"),
  "Student Affairs": t("staff.roleInfo.studentAffairs"),
  Sales: t("staff.roleInfo.sales"),
};

export type FieldErrors = Record<string, string>;
export function fieldErrors(e: unknown): { fields: FieldErrors; message: string | null } {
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

export function generatePassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%*";
  const bytes = crypto.getRandomValues(new Uint32Array(14));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

export const FIX_FIELDS_MSG = t("staff.fixHighlightedFields");

/** A last-login time in the UI language with Latin digits (lib/dates): "15 Jan 2026, 09:05" / "15 يناير 2026، 09:05 ص". */
export const fmt = (iso: string | null) => (iso ? formatDate(iso, { time: true }) : t("staff.neverLoggedIn"));

/* ═══ Users ═══════════════════════════════════════════════════════════════ */
export function useStaffUsers() {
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
      title: t(disabling ? "staff.disableNamed" : "staff.enableNamed", { name: s.full_name || s.phone_number }),
      message: disabling ? t("staff.disableMessage") : t("staff.enableMessage"),
      tone: disabling ? "danger" : "primary", confirmLabel: disabling ? t("staff.disableAction") : t("staff.enableAction"),
    }))) return;
    run(update({ id: s.id, is_active: !s.is_active }).unwrap());
  }

  async function onLogout(s: StaffMember) {
    if (!(await confirm({ title: t("staff.signOutNamed", { name: s.full_name || s.phone_number }), message: t("staff.theyWillNeedToLog"), confirmLabel: t("staff.signOutEverywhere") }))) return;
    run(logoutAll(s.id).unwrap(), t("staff.signedOutAll"));
  }

  async function onDelete(s: StaffMember) {
    if (!(await confirm({
      title: t("staff.deleteNamed", { name: s.full_name || s.phone_number }),
      message: t("staff.theAccountIsRemovedPermanently"),
      tone: "danger", confirmLabel: t("staff.deleteAccount"),
    }))) return;
    run(remove(s.id).unwrap());
  }

  return {
    me, search, setSearch, page, setPage, data, isLoading, rows, editing, setEditing, resetFor, setResetFor,
    error, notice, setNotice, canManage, manageable, toggleActive, onLogout, onDelete,
  };
}

/* ── Create / edit staff ─────────────────────────────────────────────────── */
export function useStaffEditor({ member, isSelf, onSaved }: { member: StaffMember | null; isSelf: boolean; onSaved: (msg: string) => void }) {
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
      onSaved(member ? t("staff.userUpdated") : t("staff.userCreated"));
    } catch (e) {
      const { fields, message: m } = fieldErrors(e);
      setErrors(fields); setMessage(m);
    }
  }

  /** The role checkbox toggles one role by name (the same as the current page's onChange). */
  function toggleRole(r: Role) {
    clearError("roles", "permissions");
    setSelectedRoles((prev) => { const n = new Set(prev); if (n.has(r.name)) n.delete(r.name); else n.add(r.name); return n; });
  }
  /** The extra-permission matrix: refuses additions the manager can't grant, as the current page does. */
  function changeExtra(next: Set<string>) {
    const added = [...next].filter((p) => !extra.has(p));
    if (!grantable(added)) { setMessage(t("staff.youCanTGrantPermissions")); return; }
    setExtra(next);
    clearError("permissions");
  }

  const busy = c.isLoading || u.isLoading;
  return {
    me, roles, catalog, creating, fullName, phone, password, showPw, setShowPw, superuser, setSuperuser, active, setActive,
    selectedRoles, extra, showExtra, setShowExtra, errors, message, setMessage, revalidateOnBlur, changeName, changePhone,
    changePassword, clearError, viaRoles, effective, grantable, save, toggleRole, changeExtra, busy,
  };
}

export function useResetPassword({ member, onDone }: { member: StaffMember; onDone: () => void }) {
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
  return { pw, setPw, show, setShow, error, save, isLoading };
}

/* ═══ Roles ═══════════════════════════════════════════════════════════════ */
export function useRolesList() {
  const { data: me } = useStaffMeQuery();
  const [page, setPage] = usePage(null, "roles_page");
  const { data: rolesPage, isLoading } = useListRolesPageQuery({ page });
  const roles = rolesPage?.results ?? [];
  const { data: catalog = [] } = usePermissionCatalogQuery();
  const [selectedId, setSelectedId] = useState<number | "new" | null>(null);
  const isSuper = !!me?.is_superuser;
  // The selected role may live on another page (e.g. just created/duplicated) — look it up in the full list.
  const { data: allRoles = [] } = useListRolesQuery();
  const selected = selectedId === "new" ? null : (roles.find((r) => r.id === selectedId) ?? allRoles.find((r) => r.id === selectedId) ?? null);
  return { page, setPage, rolesPage, isLoading, roles, catalog, selectedId, setSelectedId, isSuper, selected };
}

export function useRoleEditor({ role, canEdit, onSelect, usersList }: {
  role: Role | null; canEdit: boolean; onSelect: (id: number | null) => void;
  /** how the delete confirm lists the role's staff users (each screen draws its own list) */
  usersList: (users: Role["users"]) => ReactNode;
}) {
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
      title: t("staff.deleteRoleNamed", { name: role.name }),
      message: role.user_count ? <>{t("staff.theseStaffUsersLoseThe")}{usersList(role.users)}</> : t("staff.noUserHasRole"),
      tone: "danger", confirmLabel: t("staff.deleteRole"),
    });
    if (!ok) return;
    try { await remove(role.id).unwrap(); onSelect(null); } catch (e) { setError(apiErrorMessage(e)); }
  }

  const busy = c.isLoading || u.isLoading;
  return { name, setName, perms, setPerms, error, saved, readOnly, dirty, save, onDuplicate, onDelete, busy };
}
