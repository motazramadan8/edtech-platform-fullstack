import { useState } from "react";
import { Link } from "react-router-dom";
import { formatMoney, isolate } from "@/lib/money";
import {
  BookPlus, CheckCircle2, ClipboardCheck, Copy, KeyRound, LogOut, MessageCircle, Phone, RotateCcw, ShieldOff,
  StickyNote, XCircle,
} from "lucide-react";
import { ErrorBox, Modal } from "@/components/lib/ui";
import { useConfirm } from "@/lib/confirm";
import { usePermissions } from "@/lib/permissions";
import {
  apiErrorMessage, useResetStudentPasswordMutation, useStudentActionMutation, type StudentAction, type StudentProfile,
} from "@/services/academicApi";
import { t } from "@/i18n";
import { WriteAction } from "@/components/WriteAction";

/** Egyptian 01XXXXXXXXX → wa.me/201XXXXXXXXX */
const whatsapp = (phone: string) => `https://wa.me/${phone.startsWith("0") ? `2${phone}` : phone.replace(/^\+/, "")}`;

function ContactLinks({ label, phone }: { label: string; phone?: string | null }) {
  if (!phone) return null;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
      <span style={{ color: "var(--text-500)", minWidth: 70 }}>{label}</span>
      <a href={`tel:${phone}`} className="btn-secondary" style={{ padding: "4px 9px", fontSize: 11, textDecoration: "none" }} dir="ltr">
        <Phone size={11} /> {phone}
      </a>
      <a href={whatsapp(phone)} target="_blank" rel="noreferrer" className="btn-secondary"
        style={{ padding: "4px 9px", fontSize: 11, textDecoration: "none", color: "#34D399" }} aria-label={`WhatsApp ${phone}`}>
        <MessageCircle size={11} /> WhatsApp
      </a>
    </div>
  );
}

/** Student profile → action panel: account actions, course access, contact and shortcuts.
 *  Shows only what the viewer's role allows (`profile.actions`); the server re-checks everything. */
export function StudentActions({ p, onAddNote }: { p: StudentProfile; onAddNote: () => void }) {
  const a = p.actions;
  const { canArea } = usePermissions();
  const confirm = useConfirm();
  const [run, { isLoading }] = useStudentActionMutation();
  const [resetPassword, { reset: forgetReset }] = useResetStudentPasswordMutation();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [suspending, setSuspending] = useState(false);
  const [reason, setReason] = useState("");
  const [granting, setGranting] = useState(false);
  const [course, setCourse] = useState<number | "">("");
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function act(action: StudentAction, extra: { reason?: string; course?: number } = {}, ask?: { title: string; message: string; danger?: boolean }) {
    setError(null); setDone(null);
    if (ask && !(await confirm({ title: ask.title, message: ask.message, tone: ask.danger ? "danger" : "primary", confirmLabel: t("studentActions.confirm") }))) return false;
    try {
      // the reset has its own endpoint (generated password; the redesign also offers a typed one)
      const res = action === "reset_password"
        ? await resetPassword({ userId: p.user_id, generate: true }).unwrap().finally(() => forgetReset())
        : await run({ userId: p.user_id, action, ...extra }).unwrap();
      if ("temporary_password" in res && res.temporary_password) setTempPassword(res.temporary_password);
      else setDone(t(`studentActions.done_${action}`));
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
  const btn = { padding: "7px 12px", fontSize: 12 } as const;

  return (
    <section className="ce-card" style={{ padding: 16, marginBottom: 16 }} aria-label={t("studentActions.title")}>
      {p.status === "suspended" && (
        <div role="status" style={{ marginBottom: 12, padding: "10px 12px", borderRadius: 10, fontSize: 12, background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.25)", color: "#FCA5A5" }}>
          <strong>{t("studentActions.suspendedBanner")}</strong>{p.suspension_reason ? ` — ${p.suspension_reason}` : ""}
        </div>
      )}
      {p.status === "pending" && a.approve && (
        <div role="status" style={{ marginBottom: 12, padding: "10px 12px", borderRadius: 10, fontSize: 12, background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.3)", color: "#FCD34D" }}>
          {t("studentActions.pendingBanner")}
        </div>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {a.approve && (
          <WriteAction><button className="btn-primary" style={btn} disabled={isLoading}
            onClick={() => act("approve", {}, { title: t("studentActions.approveTitle", { name }), message: t("studentActions.approveBody") })}>
            <CheckCircle2 size={13} /> {t("studentActions.approve")}
          </button></WriteAction>
        )}
        {a.reject && (
          <WriteAction><button className="btn-danger" style={btn} disabled={isLoading}
            onClick={() => act("reject", {}, { title: t("studentActions.rejectTitle", { name }), message: t("studentActions.rejectBody"), danger: true })}>
            <XCircle size={13} /> {t("studentActions.reject")}
          </button></WriteAction>
        )}
        {a.unsuspend && (
          <WriteAction><button className="btn-primary" style={btn} disabled={isLoading}
            onClick={() => act("unsuspend", {}, { title: t("studentActions.unsuspendTitle", { name }), message: t("studentActions.unsuspendBody") })}>
            <RotateCcw size={13} /> {t("studentActions.unsuspend")}
          </button></WriteAction>
        )}
        {a.grant_course && (
          <WriteAction><button className="btn-secondary" style={btn} disabled={isLoading} onClick={() => { setGranting(true); setCourse(""); }}>
            <BookPlus size={13} /> {t("studentActions.grantCourse")}
          </button></WriteAction>
        )}
        {a.reset_password && (
          <WriteAction><button className="btn-secondary" style={btn} disabled={isLoading}
            onClick={() => act("reset_password", {}, { title: t("studentActions.resetTitle", { name }), message: t("studentActions.resetBody") })}>
            <KeyRound size={13} /> {t("studentActions.resetPassword")}
          </button></WriteAction>
        )}
        {a.logout_all && (
          <WriteAction><button className="btn-secondary" style={btn} disabled={isLoading}
            onClick={() => act("logout_all", {}, { title: t("studentActions.logoutTitle", { name }), message: t("studentActions.logoutBody") })}>
            <LogOut size={13} /> {t("studentActions.logoutAll")}
          </button></WriteAction>
        )}
        {a.suspend && (
          <WriteAction><button className="btn-danger" style={btn} disabled={isLoading} onClick={() => { setSuspending(true); setReason(""); }}>
            <ShieldOff size={13} /> {t("studentActions.suspend")}
          </button></WriteAction>
        )}
        {p.permissions.add_note && (
          <WriteAction><button className="btn-secondary" style={btn} onClick={onAddNote}><StickyNote size={13} /> {t("studentActions.addNote")}</button></WriteAction>
        )}
        {canArea("examReview") && (p.overview.pending_reviews ?? 0) > 0 && (
          <WriteAction><Link to={`/exams/review/${p.user_id}`} className="btn-gold" style={{ ...btn, textDecoration: "none" }}>
            <ClipboardCheck size={13} /> {t("studentActions.gradeExams", { count: p.overview.pending_reviews ?? 0 })}
          </Link></WriteAction>
        )}
        {!anyAccount && !a.grant_course && !p.permissions.add_note && (
          <span style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studentActions.noActions")}</span>
        )}
      </div>

      {p.permissions.contact && (studentPhone || c.father_phone || c.mother_phone) && (
        <div style={{ display: "grid", gap: 6, marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border-dim)" }}>
          <ContactLinks label={t("studentActions.student")} phone={studentPhone} />
          <ContactLinks label={t("studentActions.father")} phone={c.father_phone} />
          <ContactLinks label={t("studentActions.mother")} phone={c.mother_phone} />
        </div>
      )}

      <div style={{ marginTop: error || done ? 12 : 0 }}>
        <ErrorBox message={error} />
        {done && <p role="status" style={{ fontSize: 12, color: "#34D399" }}>✓ {done}</p>}
      </div>

      {suspending && (
        <Modal title={t("studentActions.suspendTitle", { name })} onClose={() => setSuspending(false)} width={480}>
          <p style={{ fontSize: 12, color: "var(--text-300)", marginBottom: 10 }}>{t("studentActions.suspendBody")}</p>
          <textarea className="ce-input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000}
            placeholder={t("studentActions.reasonPlaceholder")} aria-label={t("studentActions.reason")} dir="auto" />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            <button className="btn-secondary" onClick={() => setSuspending(false)}>{t("studentActions.cancel")}</button>
            <WriteAction><button className="btn-danger" disabled={isLoading}
              onClick={async () => { if (await act("suspend", { reason })) setSuspending(false); }}>
              <ShieldOff size={13} /> {t("studentActions.suspend")}
            </button></WriteAction>
          </div>
        </Modal>
      )}

      {granting && (
        <Modal title={t("studentActions.grantTitle", { name })} onClose={() => setGranting(false)} width={480}>
          <p style={{ fontSize: 12, color: "var(--text-300)", marginBottom: 10 }}>{t("studentActions.grantBody")}</p>
          {p.grantable_courses?.length ? (
            <select className="ce-input" value={course} onChange={(e) => setCourse(e.target.value ? Number(e.target.value) : "")} aria-label={t("studentActions.course")}>
              <option value="">{t("studentActions.chooseCourse")}</option>
              {p.grantable_courses.map((x) => <option key={x.id} value={x.id}>{isolate(x.title)}{Number(x.price) > 0 ? ` — ${isolate(formatMoney(x.price))}` : ""}</option>)}
            </select>
          ) : <p style={{ fontSize: 12, color: "var(--text-500)" }}>{t("studentActions.noCoursesToGrant")}</p>}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            <button className="btn-secondary" onClick={() => setGranting(false)}>{t("studentActions.cancel")}</button>
            <WriteAction><button className="btn-primary" disabled={isLoading || course === ""}
              onClick={async () => { if (course !== "" && await act("grant_course", { course })) setGranting(false); }}>
              <BookPlus size={13} /> {t("studentActions.grant")}
            </button></WriteAction>
          </div>
        </Modal>
      )}

      {tempPassword && (
        <Modal title={t("studentActions.tempPasswordTitle")} onClose={() => { setTempPassword(null); setCopied(false); }} width={460}>
          <p style={{ fontSize: 12, color: "var(--text-300)", marginBottom: 12, lineHeight: 1.6 }}>{t("studentActions.tempPasswordBody")}</p>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <code dir="ltr" style={{ flex: 1, padding: "10px 12px", borderRadius: 10, background: "var(--navy-950)", border: "1px solid var(--border-medium)", fontSize: 16, letterSpacing: 1, color: "var(--gold-500)" }}>
              {tempPassword}
            </code>
            <button className="btn-secondary" onClick={async () => { try { await navigator.clipboard.writeText(tempPassword); setCopied(true); } catch { /* blocked */ } }}>
              <Copy size={13} /> {copied ? t("studentActions.copied") : t("studentActions.copy")}
            </button>
          </div>
          <p style={{ fontSize: 11, color: "#FCD34D", marginTop: 10 }}>{t("studentActions.tempPasswordOnce")}</p>
        </Modal>
      )}
    </section>
  );
}

/** "Remove access" button shown next to each enrolled course (profile → Courses & progress). */
export function RevokeCourseButton({ p, courseId, title }: { p: StudentProfile; courseId: number; title: string }) {
  const [run, { isLoading }] = useStudentActionMutation();
  const confirm = useConfirm();
  if (!p.actions.revoke_course) return null;
  return (
    <WriteAction><button className="ce-icon-btn" style={{ color: "#FCA5A5", fontSize: 11 }} disabled={isLoading}
      title={t("studentActions.revokeCourse")} aria-label={`${t("studentActions.revokeCourse")}: ${title}`}
      onClick={async () => {
        if (await confirm({ title: t("studentActions.revokeTitle", { title }), message: t("studentActions.revokeBody"), tone: "danger", confirmLabel: t("studentActions.revokeCourse") })) {
          try { await run({ userId: p.user_id, action: "revoke_course", course: courseId }).unwrap(); } catch { /* shown by refetch */ }
        }
      }}>
      <XCircle size={13} />
    </button></WriteAction>
  );
}
