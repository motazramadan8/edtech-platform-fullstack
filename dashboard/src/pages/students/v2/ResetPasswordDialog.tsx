/**
 * Student profile (staff_ui_v2) → "Reset password": choose (generate or type) → confirm → the password shown ONCE
 * with a copy button. The button is drawn only when the server's `actions.reset_password` allows it (the
 * students.reset_password permission on the student's track); the server re-checks everything.
 *
 * The password never outlives the dialog: it lives in this component's state only, the mutation is reset() right
 * after the answer (RTK Query would otherwise keep the answer and the typed password in the store), and closing
 * clears everything.
 */
import { useState } from "react";
import { Copy, KeyRound, ShieldAlert } from "lucide-react";
import { Alert, Btn, Field, Input } from "@/components/kit/ui";
import { Dialog, Notice } from "@/components/kit/list";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { apiErrorMessage, useResetStudentPasswordMutation } from "@/services/academicApi";
import { WriteAction } from "@/components/WriteAction";

type Mode = "generate" | "type";
type Step = "choose" | "confirm" | "shown";
const RADIO = "mt-0.5 size-4 accent-ui-primary";

export function ResetPasswordButton({ userId, name, disabled }: { userId: number; name: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <WriteAction><Btn size="sm" data-action="reset-password" disabled={disabled} onClick={() => setOpen(true)}>
        <KeyRound size={14} aria-hidden="true" /> {t("resetPassword.action")}
      </Btn></WriteAction>
      {open && <ResetPasswordDialog userId={userId} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}

export function ResetPasswordDialog({ userId, name, onClose }: { userId: number; name: string; onClose: () => void }) {
  const [resetPassword, { isLoading, reset: forgetRequest }] = useResetStudentPasswordMutation();
  const [step, setStep] = useState<Step>("choose");
  const [mode, setMode] = useState<Mode>("generate");
  const [typed, setTyped] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    setShown(null); setTyped(""); setCopied(false); setError(null);
    forgetRequest();
    onClose();
  }

  async function submit() {
    setError(null);
    try {
      const res = await resetPassword(mode === "generate" ? { userId, generate: true } : { userId, password: typed }).unwrap();
      setShown(res.temporary_password);
      setStep("shown");
    } catch (err) {
      const status = (err as { status?: unknown })?.status;
      setError(status === 429 ? t("resetPassword.throttled") : apiErrorMessage(err, t("resetPassword.failed")));
      setStep("choose");
    } finally {
      setTyped("");      // the typed password is not needed any more: shown from the answer, or typed again
      forgetRequest();   // neither the answer nor the request body stays in the store
    }
  }

  const title = step === "shown" ? t("resetPassword.shownTitle") : t("resetPassword.title", { name });
  const canContinue = mode === "generate" || typed.length > 0;

  return (
    <Dialog title={title} onClose={close} width={480}
      footer={
        step === "choose" ? <>
          <Btn onClick={close}>{t("resetPassword.cancel")}</Btn>
          <Btn tone="primary" data-action="continue" disabled={!canContinue} onClick={() => { setError(null); setStep("confirm"); }}>
            {t("resetPassword.continue")}
          </Btn>
        </> : step === "confirm" ? <>
          <Btn onClick={() => setStep("choose")} disabled={isLoading}>{t("resetPassword.back")}</Btn>
          <WriteAction><Btn tone="danger" data-action="confirm-reset" disabled={isLoading} onClick={submit}>
            <KeyRound size={14} aria-hidden="true" /> {t("resetPassword.confirm")}
          </Btn></WriteAction>
        </> : <Btn tone="primary" data-action="done" onClick={close}>{t("resetPassword.done")}</Btn>
      }>
      <div data-reset-password-dialog data-step={step} className="flex flex-col gap-4">
        {step === "choose" && (
          <>
            <p className="m-0 text-[13px] leading-relaxed text-ui-ink-soft">{t("resetPassword.chooseBody")}</p>
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="sr-only">{t("resetPassword.howLabel")}</legend>
              {(["generate", "type"] as const).map((m) => (
                <label key={m} data-reset-mode={m}
                  className={cn("flex cursor-pointer gap-2.5 rounded-xl border px-3 py-2.5",
                    mode === m ? "border-ui-primary-ink/50 bg-ui-tint-primary" : "border-ui-line")}>
                  <input type="radio" name="reset-mode" className={RADIO} checked={mode === m} onChange={() => { setMode(m); setError(null); }} />
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-semibold text-ui-ink">{t(`resetPassword.mode_${m}`)}</span>
                    <span className="mt-0.5 block text-xs text-ui-ink-muted">{t(`resetPassword.mode_${m}_hint`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {mode === "type" && (
              <Field label={t("resetPassword.typedLabel")} hint={t("resetPassword.typedHint")}>
                <Input type="password" dir="ltr" autoComplete="new-password" value={typed} maxLength={128}
                  onChange={(e) => { setTyped(e.target.value); setError(null); }} />
              </Field>
            )}
            <Alert message={error} />
          </>
        )}

        {step === "confirm" && (
          <>
            <p className="m-0 text-[13px] leading-relaxed text-ui-ink-soft">{t("resetPassword.confirmBody", { name })}</p>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px] text-ui-ink">
              <li className="flex items-start gap-2"><ShieldAlert size={14} className="mt-0.5 flex-none text-ui-warn" aria-hidden="true" />{t("resetPassword.effectSessions")}</li>
              <li className="flex items-start gap-2"><ShieldAlert size={14} className="mt-0.5 flex-none text-ui-warn" aria-hidden="true" />{t("resetPassword.effectMustChange")}</li>
            </ul>
          </>
        )}

        {step === "shown" && shown && (
          <>
            <p className="m-0 text-[13px] leading-relaxed text-ui-ink-soft">{t("resetPassword.shownBody")}</p>
            <div className="flex items-center gap-2">
              <code data-temporary-password dir="ltr" className="flex-1 rounded-xl border border-ui-line-strong bg-ui-sunken px-3 py-2.5 text-base tracking-wider text-ui-ink">{shown}</code>
              <Btn data-action="copy" onClick={async () => { try { await navigator.clipboard.writeText(shown); setCopied(true); } catch { /* blocked */ } }}>
                <Copy size={14} aria-hidden="true" /> {copied ? t("resetPassword.copied") : t("resetPassword.copy")}
              </Btn>
            </div>
            <Notice tone="warn">{t("resetPassword.shownOnce")}</Notice>
          </>
        )}
      </div>
    </Dialog>
  );
}
