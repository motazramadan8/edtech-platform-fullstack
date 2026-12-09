/**
 * The redesigned profile's action panel and "remove access" button: the same actions, confirms, requests and rules
 * as the current ones (StudentActions.tsx). Each button shows only when the server's `profile.actions` (or the
 * viewer's area / note permission) allows it; the server re-checks everything.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  BookPlus, CheckCircle2, ClipboardCheck, LogOut, MessageCircle, Phone, RotateCcw, ShieldOff, StickyNote, XCircle,
} from "lucide-react";
import { btnClass, FOCUS } from "@/components/kit/styles";
import { Alert, Btn, Card, Field, Muted, Select, Status, Textarea } from "@/components/kit/ui";
import { Dialog, Notice } from "@/components/kit/list";
import { t } from "@/i18n";
import { formatMoney, isolate } from "@/lib/money";
import { useConfirm } from "@/lib/confirm";
import { usePermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { apiErrorMessage, useStudentActionMutation, type StudentAction, type StudentProfile } from "@/services/academicApi";
import { ResetPasswordButton } from "./ResetPasswordDialog";
import { WriteAction } from "@/components/WriteAction";

/** Egyptian 01XXXXXXXXX → wa.me/201XXXXXXXXX (as the current panel) */
const whatsapp = (phone: string) => `https://wa.me/${phone.startsWith("0") ? `2${phone}` : phone.replace(/^\+/, "")}`;

function ContactLinks({ who, phone }: { who: string; phone?: string | null }) {
  if (!phone) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      <span className="min-w-16 text-ui-ink-muted">{who}</span>
      <a href={`tel:${phone}`} dir="ltr" className={btnClass("quiet", "sm")}><Phone size={13} aria-hidden="true" /> {phone}</a>
      <a href={whatsapp(phone)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${phone}`} className={cn(btnClass("quiet", "sm"), "text-ui-good")}>
        <MessageCircle size={13} aria-hidden="true" /> WhatsApp
      </a>
    </div>
  );
}

export function ProfileActions({ p, onAddNote }: { p: StudentProfile; onAddNote: () => void }) {
  const a = p.actions;
  const { canArea } = usePermissions();
  const confirm = useConfirm();
  const [run, { isLoading }] = useStudentActionMutation();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [suspending, setSuspending] = useState(false);
  const [reason, setReason] = useState("");
  const [granting, setGranting] = useState(false);
  const [course, setCourse] = useState<number | "">("");

  async function act(action: StudentAction, extra: { reason?: string; course?: number } = {}, ask?: { title: string; message: string; danger?: boolean }) {
    setError(null); setDone(null);
    if (ask && !(await confirm({ title: ask.title, message: ask.message, tone: ask.danger ? "danger" : "primary", confirmLabel: t("studentActions.confirm") }))) return false;
    try {
      await run({ userId: p.user_id, action, ...extra }).unwrap();
      setDone(t(`studentActions.done_${action}`));
      return true;
    } catch (err) {
      setError(apiErrorMessage(err, t("studentActions.failed")));
      return false;
    }
  }

  const c = p.contact ?? {};
  const studentPhone = p.account.phone_number ?? c.personal_phone ?? c.phone_number ?? null;
  const anyAccount = a.approve || a.reject || a.suspend || a.unsuspend || a.reset_password || a.logout_all;
  const name = p.name;
  const pending = p.overview.pending_reviews ?? 0;

  return (
    <Card className="flex flex-col gap-3 p-4">
      <section aria-label={t("studentActions.title")} className="flex flex-col gap-3">
        {p.status === "suspended" && (
          <Notice tone="bad"><strong>{t("studentActions.suspendedBanner")}</strong>{p.suspension_reason ? ` — ${p.suspension_reason}` : ""}</Notice>
        )}
        {p.status === "pending" && a.approve && <Notice tone="warn">{t("studentActions.pendingBanner")}</Notice>}

        <div className="flex flex-wrap items-center gap-2">
          {a.approve && (
            <WriteAction><Btn tone="primary" size="sm" disabled={isLoading}
              onClick={() => act("approve", {}, { title: t("studentActions.approveTitle", { name }), message: t("studentActions.approveBody") })}>
              <CheckCircle2 size={14} aria-hidden="true" /> {t("studentActions.approve")}
            </Btn></WriteAction>
          )}
          {a.reject && (
            <WriteAction><Btn tone="danger" size="sm" disabled={isLoading}
              onClick={() => act("reject", {}, { title: t("studentActions.rejectTitle", { name }), message: t("studentActions.rejectBody"), danger: true })}>
              <XCircle size={14} aria-hidden="true" /> {t("studentActions.reject")}
            </Btn></WriteAction>
          )}
          {a.unsuspend && (
            <WriteAction><Btn tone="primary" size="sm" disabled={isLoading}
              onClick={() => act("unsuspend", {}, { title: t("studentActions.unsuspendTitle", { name }), message: t("studentActions.unsuspendBody") })}>
              <RotateCcw size={14} aria-hidden="true" /> {t("studentActions.unsuspend")}
            </Btn></WriteAction>
          )}
          {a.grant_course && (
            <WriteAction><Btn size="sm" disabled={isLoading} onClick={() => { setGranting(true); setCourse(""); }}>
              <BookPlus size={14} aria-hidden="true" /> {t("studentActions.grantCourse")}
            </Btn></WriteAction>
          )}
          {/* its own dialog: generate or type, confirm, then the password shown once (ResetPasswordDialog.tsx) */}
          {a.reset_password && <ResetPasswordButton userId={p.user_id} name={name} disabled={isLoading} />}
          {a.logout_all && (
            <WriteAction><Btn size="sm" disabled={isLoading}
              onClick={() => act("logout_all", {}, { title: t("studentActions.logoutTitle", { name }), message: t("studentActions.logoutBody") })}>
              <LogOut size={14} aria-hidden="true" /> {t("studentActions.logoutAll")}
            </Btn></WriteAction>
          )}
          {a.suspend && (
            <WriteAction><Btn tone="danger" size="sm" disabled={isLoading} onClick={() => { setSuspending(true); setReason(""); }}>
              <ShieldOff size={14} aria-hidden="true" /> {t("studentActions.suspend")}
            </Btn></WriteAction>
          )}
          {p.permissions.add_note && (
            <WriteAction><Btn size="sm" onClick={onAddNote}><StickyNote size={14} aria-hidden="true" /> {t("studentActions.addNote")}</Btn></WriteAction>
          )}
          {canArea("examReview") && pending > 0 && (
            <WriteAction><Link to={`/exams/review/${p.user_id}`} className={btnClass("accent", "sm")}>
              <ClipboardCheck size={14} aria-hidden="true" /> {t("studentActions.gradeExams", { count: pending })}
            </Link></WriteAction>
          )}
          {!anyAccount && !a.grant_course && !p.permissions.add_note && <Muted>{t("studentActions.noActions")}</Muted>}
        </div>

        {p.permissions.contact && (studentPhone || c.father_phone || c.mother_phone) && (
          <div className="flex flex-col gap-2 border-t border-ui-line pt-3">
            <ContactLinks who={t("studentActions.student")} phone={studentPhone} />
            <ContactLinks who={t("studentActions.father")} phone={c.father_phone} />
            <ContactLinks who={t("studentActions.mother")} phone={c.mother_phone} />
          </div>
        )}

        <Alert message={error} />
        <Status>{done && `✓ ${done}`}</Status>
      </section>

      {suspending && (
        <Dialog title={t("studentActions.suspendTitle", { name })} onClose={() => setSuspending(false)} width={480}
          footer={<>
            <Btn onClick={() => setSuspending(false)}>{t("studentActions.cancel")}</Btn>
            <WriteAction><Btn tone="danger" disabled={isLoading} onClick={async () => { if (await act("suspend", { reason })) setSuspending(false); }}>
              <ShieldOff size={14} aria-hidden="true" /> {t("studentActions.suspend")}
            </Btn></WriteAction>
          </>}>
          <p className="m-0 text-[13px] text-ui-ink-soft">{t("studentActions.suspendBody")}</p>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000}
            placeholder={t("studentActions.reasonPlaceholder")} aria-label={t("studentActions.reason")} dir="auto" />
        </Dialog>
      )}

      {granting && (
        <Dialog title={t("studentActions.grantTitle", { name })} onClose={() => setGranting(false)} width={480}
          footer={<>
            <Btn onClick={() => setGranting(false)}>{t("studentActions.cancel")}</Btn>
            <WriteAction><Btn tone="primary" disabled={isLoading || course === ""}
              onClick={async () => { if (course !== "" && await act("grant_course", { course })) setGranting(false); }}>
              <BookPlus size={14} aria-hidden="true" /> {t("studentActions.grant")}
            </Btn></WriteAction>
          </>}>
          <p className="m-0 text-[13px] text-ui-ink-soft">{t("studentActions.grantBody")}</p>
          {p.grantable_courses?.length ? (
            <Field label={t("studentActions.course")}>
              <Select value={course} onChange={(e) => setCourse(e.target.value ? Number(e.target.value) : "")}>
                <option value="">{t("studentActions.chooseCourse")}</option>
                {p.grantable_courses.map((x) => <option key={x.id} value={x.id}>{isolate(x.title)}{Number(x.price) > 0 ? ` — ${isolate(formatMoney(x.price))}` : ""}</option>)}
              </Select>
            </Field>
          ) : <Muted>{t("studentActions.noCoursesToGrant")}</Muted>}
        </Dialog>
      )}

    </Card>
  );
}

/** "Remove access" next to each enrolled course (profile → Courses & progress), as the current one. */
export function RevokeCourseButton({ p, courseId, title }: { p: StudentProfile; courseId: number; title: string }) {
  const [run, { isLoading }] = useStudentActionMutation();
  const confirm = useConfirm();
  if (!p.actions.revoke_course) return null;
  return (
    <WriteAction><button type="button" disabled={isLoading} title={t("studentActions.revokeCourse")} aria-label={`${t("studentActions.revokeCourse")}: ${title}`}
      className={cn("grid size-7 place-items-center rounded-lg text-ui-bad hover:bg-ui-bad-bg disabled:opacity-50", FOCUS)}
      onClick={async () => {
        if (await confirm({ title: t("studentActions.revokeTitle", { title }), message: t("studentActions.revokeBody"), tone: "danger", confirmLabel: t("studentActions.revokeCourse") })) {
          try { await run({ userId: p.user_id, action: "revoke_course", course: courseId }).unwrap(); } catch { /* shown by refetch */ }
        }
      }}>
      <XCircle size={14} aria-hidden="true" />
    </button></WriteAction>
  );
}
