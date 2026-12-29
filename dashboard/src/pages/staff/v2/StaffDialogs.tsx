/**
 * The redesigned staff dialogs (wave 4 G5): create / edit a staff user and set a new password. The state, the checks
 * and the bodies are the current page's, through the shared hooks (useStaffEditor, useResetPassword in
 * ../useStaffPage): the same fields, the same password field and flow (show, generate, copy; nothing stored or
 * logged), the superuser box for superusers only, the role boxes a manager may grant, and the extra permissions.
 */
import { Copy, Eye, EyeOff, KeyRound, UserCog, Wand2 } from "lucide-react";
import { Dialog } from "@/components/kit/list";
import { Alert, Btn, Chip, Field, Input, Muted } from "@/components/kit/ui";
import { FOCUS } from "@/components/kit/styles";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { StaffMember } from "@/services/staffApi";
import { roleLabel } from "@/lib/roles";
import { FIX_FIELDS_MSG, generatePassword, ROLE_INFO, useResetPassword, useStaffEditor } from "../useStaffPage";
import { PermissionGrid } from "./PermissionGrid";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";

const ICON_BTN = cn("grid size-8 place-items-center rounded-lg text-ui-ink-soft hover:bg-ui-sunken", FOCUS);
const SECTION = "m-0 mt-1 text-xs font-bold uppercase tracking-wide text-ui-primary-ink";
const BOX = "size-4 accent-ui-primary";

export function StaffEditorDialog({ member, isSelf, onClose, onSaved }: {
  member: StaffMember | null; isSelf: boolean; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const {
    me, roles, catalog, fullName, phone, password, showPw, setShowPw, superuser, setSuperuser, active, setActive,
    selectedRoles, extra, showExtra, setShowExtra, errors, message, revalidateOnBlur, changeName, changePhone,
    changePassword, clearError, viaRoles, effective, grantable, save, toggleRole, changeExtra, busy,
  } = useStaffEditor({ member, isSelf, onSaved });
  const extraCount = [...extra].filter((p) => !viaRoles.has(p)).length;

  return (
    <Dialog title={member ? t("staffV2.editTitle", { name: member.full_name || member.phone_number }) : t("staff.addStaffUser")}
      onClose={onClose} width={880}
      footer={<>
        <Btn onClick={onClose} disabled={busy}>{t("staff.cancel")}</Btn>
        <WriteAction><Btn tone="primary" onClick={save} disabled={busy} data-action="save-staff">
          {busy ? t("staffV2.saving") : member ? t("staffV2.saveChanges") : <><UserCog size={15} aria-hidden="true" /> {t("staff.createStaffUser")}</>}
        </Btn></WriteAction>
      </>}>
      {/* The generic "fix the fields" banner disappears as soon as every field error is resolved. */}
      <Alert message={message === FIX_FIELDS_MSG && Object.keys(errors).length === 0 ? null : message} />
      <h3 className={SECTION}>{t("staffV2.account")}</h3>
      <div className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
        <Field label={t("staff.fullName")} error={errors.full_name}>
          <Input value={fullName} onChange={(e) => changeName(e.target.value)} placeholder={t("staff.eGMonaAli")} aria-invalid={!!errors.full_name} />
        </Field>
        <Field label={t("staff.phoneNumberLogin")} error={errors.phone_number}>
          <Input dir="ltr" inputMode="tel" value={phone} onChange={(e) => changePhone(e.target.value)}
            onBlur={() => phone && revalidateOnBlur("phone_number", phone)} placeholder="01XXXXXXXXX" aria-invalid={!!errors.phone_number} />
        </Field>
        {!member && (
          <div className="flex flex-col gap-2 text-[13px] font-semibold text-ui-ink-soft">
            <span aria-hidden="true">{t("staff.password")}</span>
            {/* the current page's field: the show / generate / copy controls sit inside it */}
            <div className="relative">
              <Input type={showPw ? "text" : "password"} value={password} onChange={(e) => changePassword(e.target.value)}
                onBlur={() => password && revalidateOnBlur("password", password)}
                placeholder={t("staff.min8CharsNotOnly")} className={password ? "pe-28" : "pe-20"} aria-label={t("staff.password")}
                aria-invalid={!!errors.password} autoComplete="new-password" />
              <div className="absolute end-1.5 top-1/2 flex -translate-y-1/2 gap-0.5">
                <button type="button" className={ICON_BTN} onClick={() => setShowPw(!showPw)}
                  aria-label={showPw ? t("staffV2.hidePassword") : t("staffV2.showPassword")} title={showPw ? t("staffV2.hide") : t("staffV2.show")}>
                  {showPw ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                </button>
                <button type="button" className={ICON_BTN} title={t("staff.generateAStrongPassword")} aria-label={t("staff.generateAStrongPassword")}
                  onClick={() => { changePassword(generatePassword()); setShowPw(true); }}>
                  <Wand2 size={15} aria-hidden="true" />
                </button>
                {password && (
                  <button type="button" className={ICON_BTN} title={t("staff.copy")} aria-label={t("staff.copyPassword")}
                    onClick={() => navigator.clipboard?.writeText(password)}>
                    <Copy size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
            {errors.password && <span className="text-xs font-normal text-ui-bad">{errors.password}</span>}
          </div>
        )}
      </div>

      {isSelf ? (
        <Muted>{t("staff.youCanChangeYourOwn")}</Muted>
      ) : (
        <>
          <div className="flex flex-wrap gap-5">
            <label className="flex cursor-pointer items-center gap-2 text-[13.5px] text-ui-ink">
              <input type="checkbox" className={BOX} checked={active} onChange={(e) => { setActive(e.target.checked); clearError("is_active"); }} />
              {t("staff.activeCanLogIn")}
            </label>
            {me?.is_superuser && (
              <label className="flex cursor-pointer items-center gap-2 text-[13.5px] text-ui-ink">
                <input type="checkbox" className={BOX} checked={superuser}
                  onChange={(e) => { setSuperuser(e.target.checked); clearError("is_superuser", "roles", "permissions"); }} />
                <span><b className="text-ui-accent-ink">{t("staff.superuser")}</b> {t("staff.everyPermissionIncludingManagingStaff")}</span>
              </label>
            )}
          </div>
          {errors.is_superuser && <p className="m-0 text-xs text-ui-bad">{errors.is_superuser}</p>}
          {errors.is_active && <p className="m-0 text-xs text-ui-bad">{errors.is_active}</p>}

          {!superuser && (
            <>
              <h3 className={SECTION}>{t("staffV2.roles")}</h3>
              <div className="grid gap-2 sm:grid-cols-[repeat(auto-fill,minmax(250px,1fr))]">
                {roles.map((r) => {
                  const on = selectedRoles.has(r.name);
                  const allowed = on || grantable(r.permissions);
                  return (
                    <label key={r.id} data-role-option title={allowed ? undefined : t("staffV2.cantGrantRole")}
                      className={cn("flex gap-2.5 rounded-xl border px-3 py-2.5",
                        on ? "border-ui-primary-ink/50 bg-ui-tint-primary" : "border-ui-line",
                        allowed ? "cursor-pointer" : "cursor-not-allowed opacity-50")}>
                      <input type="checkbox" className={cn(BOX, "mt-0.5")} checked={on} disabled={!allowed} onChange={() => toggleRole(r)} />
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-1.5 text-[13.5px] font-semibold text-ui-ink">
                          {roleLabel(r.name)}{!r.is_builtin && <Chip>{t("staff.custom")}</Chip>}
                        </span>
                        <span className="mt-0.5 block text-xs text-ui-ink-muted">{ROLE_INFO[r.name] ?? t("staffV2.permissionCount", { count: r.permissions.length })}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {errors.roles && <p className="m-0 text-xs text-ui-bad">{errors.roles}</p>}

              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className={SECTION}>{t("staffV2.extraPermissions")}</h3>
                <span className="text-xs tabular-nums text-ui-ink-muted">
                  {t("staffV2.effective", { effective: effective.size, fromRoles: viaRoles.size, extra: extraCount })}
                </span>
                <Btn size="sm" className="ms-auto" onClick={() => setShowExtra(!showExtra)} aria-expanded={showExtra}>
                  {showExtra ? t("staffV2.hide") : t("staffV2.customize")}
                </Btn>
              </div>
              {showExtra && (
                <>
                  <Muted>{t("staff.lockedBoxesComeFromThe")}</Muted>
                  <PermissionGrid catalog={catalog} value={extra} onChange={changeExtra} inherited={viaRoles} />
                </>
              )}
              {errors.permissions && <p className="m-0 text-xs text-ui-bad">{errors.permissions}</p>}
            </>
          )}
        </>
      )}
    </Dialog>
  );
}

export function ResetPasswordDialog({ member, onClose, onDone }: { member: StaffMember; onClose: () => void; onDone: () => void }) {
  const readOnly = useReadOnly();
  const { pw, setPw, show, setShow, error, save, isLoading } = useResetPassword({ member, onDone });
  return (
    <Dialog title={t("staffV2.resetTitle", { name: member.full_name || member.phone_number })} onClose={onClose} width={480}
      footer={<>
        <Btn onClick={onClose}>{t("staff.cancel")}</Btn>
        <WriteAction><Btn tone="primary" disabled={isLoading} onClick={save}><KeyRound size={15} aria-hidden="true" /> {isLoading ? t("staffV2.saving") : t("staffV2.setPassword")}</Btn></WriteAction>
      </>}>
      <Alert message={error} />
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1">
          <Input type={show ? "text" : "password"} value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !readOnly && save()}
            placeholder={t("staff.newPassword")} aria-label={t("staff.newPassword")} className="pe-11" />
          <button type="button" className={cn(ICON_BTN, "absolute end-1.5 top-1/2 -translate-y-1/2")} onClick={() => setShow(!show)}
            aria-label={show ? t("staffV2.hidePassword") : t("staffV2.showPassword")}>
            {show ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
          </button>
        </div>
        <Btn onClick={() => { setPw(generatePassword()); setShow(true); }}><Wand2 size={15} aria-hidden="true" /> {t("staff.generate")}</Btn>
        {pw && <Btn size="icon" aria-label={t("staff.copyPassword")} onClick={() => navigator.clipboard?.writeText(pw)}><Copy size={15} aria-hidden="true" /></Btn>}
      </div>
      <Muted>{t("staff.theyWillBeSignedOut")}</Muted>
    </Dialog>
  );
}
