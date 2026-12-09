import { useState } from "react";
import { Search, CheckCircle2, XCircle, GraduationCap, FileImage, User, Phone, MapPin, BookOpen, X, Ban, RotateCcw, Pencil } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Empty, ErrorBox, Field, Modal } from "@/components/lib/ui";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { StudentsV2 } from "./v2/StudentsV2";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import {
  useGetStudentsQuery, useApproveStudentMutation, useRejectStudentMutation,
  useSuspendStudentMutation, useUnsuspendStudentMutation, useUpdateStudentMutation,
  useGetPendingTracksPageQuery, useDecidePendingMutation,
} from "@/services/studentsApi";
import {
  useGetContactSlotsQuery, useGetEducationSystemsQuery, useGetGovernoratesQuery, useGetNationalitiesQuery,
} from "@/services/settingsApi";
import { useCan, usePermissions } from "@/lib/permissions";
import { apiErrorMessage } from "@/services/libraryApi";
import { formatDate } from "@/lib/utils";
import type { PendingStudent, Student, StudentStatus } from "@/types";
import { useConfirm } from "@/lib/confirm";
import { currentLanguage, t } from "@/i18n";
import { Link } from "react-router-dom";
import { WriteAction } from "@/components/WriteAction";

/** Opens the full student profile (exams, progress, activity, notes) when the role allows it. */
function ProfileLink({ userId }: { userId: number | null | undefined }) {
  const { canArea } = usePermissions();
  if (!userId || !canArea("studentProfile")) return null;
  return (
    <Link to={`/students/${userId}/profile`} className="btn-secondary"
      style={{ padding: "7px 16px", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none" }}>
      <User size={13} /> {t("studentProfile.openFullProfile")}
    </Link>
  );
}

const STATUS_BADGE: Record<StudentStatus, { cls: string; label: string }> = {
  pending: { cls: "badge-amber", label: t("students.pendingReview") },
  approved: { cls: "badge-green", label: t("students.approved") },
  suspended: { cls: "badge-red", label: t("students.suspended") },
};

function studentStatus(s: Student): StudentStatus {
  return s.status ?? (s.is_suspended ? "suspended" : s.is_approved ? "approved" : "pending");
}

function StatusBadge({ student, style }: { student: Student; style?: React.CSSProperties }) {
  const { cls, label } = STATUS_BADGE[studentStatus(student)];
  return <span className={`badge ${cls}`} style={style}>{label}</span>;
}

interface StudentActions {
  onApprove: () => void;
  onReject: () => void;
  onSuspend: () => void;
  onUnsuspend: () => void;
}

/** Buttons available for a student in its current status. */
function ActionButtons({ student, actions, size }: { student: Student; actions: StudentActions; size: "sm" | "md" }) {
  const { can } = usePermissions();
  const st = studentStatus(student);
  if (!can("students.change_generalsecondarystudent")) return null; // approve / reject / suspend need "change"
  const pad = size === "sm" ? { padding: "5px 10px", fontSize: 11 } : { padding: "7px 16px", fontSize: 12 };
  const icon = size === "sm" ? 12 : 13;
  return (
    <>
      {st === "pending" && (
        <>
          <WriteAction><button className="btn-primary" style={pad} onClick={actions.onApprove}>
            <CheckCircle2 size={icon} /> {t("students.approve")}
          </button></WriteAction>
          <WriteAction><button className="btn-danger" style={pad} onClick={actions.onReject}>
            <XCircle size={icon} /> {t("students.reject")}
          </button></WriteAction>
        </>
      )}
      {st === "approved" && (
        <WriteAction><button className="btn-danger" style={pad} onClick={actions.onSuspend} title={t("students.blockThisStudentFromLogging")}>
          <Ban size={icon} /> {t("students.suspend")}
        </button></WriteAction>
      )}
      {st === "suspended" && (
        <WriteAction><button className="btn-secondary" style={pad} onClick={actions.onUnsuspend} title={t("students.restoreThisStudentSAccess")}>
          <RotateCcw size={icon} /> {t("students.reactivate")}
        </button></WriteAction>
      )}
    </>
  );
}

const GRADES: Record<string, string> = { "1": "1st secondary", "2": "2nd secondary", "3": "3rd secondary" };
const GENDERS: Record<string, string> = { M: "Male", F: "Female" };
const DAYS: Record<string, string> = { sat: "Saturday", sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday" };

/* ── Edit student dialog ──────────────────────────────────── */
type EditForm = Pick<Student,
  "first_name" | "second_name" | "third_name" | "last_name" | "gender" | "personal_phone" | "father_phone" |
  "mother_phone" | "guardian_occupation" | "academic_grade" | "school_name" | "preferred_contact_day"> & {
  age: string; email: string; nationality: string; governorate: string; education_system: string; preferred_contact_time: string;
};
type FieldKey = keyof EditForm;

function EditStudentDialog({ student, onClose, onSaved }: { student: Student; onClose: () => void; onSaved: (s: Student) => void }) {
  const [form, setForm] = useState<EditForm>({
    first_name: student.first_name ?? "", second_name: student.second_name ?? "", third_name: student.third_name ?? "",
    last_name: student.last_name ?? "", age: student.age != null ? String(student.age) : "", gender: student.gender ?? "",
    personal_phone: student.personal_phone ?? "", father_phone: student.father_phone ?? "", mother_phone: student.mother_phone ?? "",
    email: student.email ?? "", guardian_occupation: student.guardian_occupation ?? "",
    academic_grade: student.academic_grade ?? "", school_name: student.school_name ?? "",
    nationality: String(student.nationality ?? ""), governorate: String(student.governorate ?? ""),
    education_system: String(student.education_system ?? ""), preferred_contact_day: student.preferred_contact_day ?? "",
    preferred_contact_time: String(student.preferred_contact_time ?? ""),
  });
  const [errors, setErrors] = useState<Partial<Record<FieldKey | "detail", string>>>({});
  const [update, { isLoading }] = useUpdateStudentMutation();
  const { data: nationalities = [] } = useGetNationalitiesQuery();
  const { data: governorates = [] } = useGetGovernoratesQuery();
  const { data: systems = [] } = useGetEducationSystemsQuery();
  const { data: slots = [] } = useGetContactSlotsQuery();

  const set = (k: FieldKey) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: undefined, detail: undefined }));
  };
  const loginChanged = form.personal_phone.replace(/\s/g, "") !== (student.personal_phone ?? "");

  async function save() {
    const required: FieldKey[] = ["first_name", "second_name", "third_name", "last_name", "age", "personal_phone",
      "father_phone", "mother_phone", "school_name", "guardian_occupation"];
    const missing = Object.fromEntries(required.filter((k) => !String(form[k]).trim()).map((k) => [k, "Required"]));
    if (Object.keys(missing).length) { setErrors(missing); return; }
    // Send only what changed.
    const initial: Record<string, unknown> = { ...student, age: student.age != null ? String(student.age) : "" };
    const body: Record<string, unknown> = {};
    (Object.keys(form) as FieldKey[]).forEach((k) => {
      const v = form[k];
      if (String(v) !== String(initial[k] ?? "")) body[k] = ["nationality", "governorate", "education_system", "preferred_contact_time", "age"].includes(k) ? (v === "" ? null : Number(v)) : v;
    });
    if (!Object.keys(body).length) { onClose(); return; }
    try {
      const updated = await update({ id: student.id, ...body } as never).unwrap();
      onSaved(updated);
    } catch (e) {
      const data = (e as { data?: Record<string, unknown> }).data ?? {};
      const mapped: Record<string, string> = {};
      Object.entries(data).forEach(([k, v]) => { mapped[k] = Array.isArray(v) ? String(v[0]) : String(v); });
      setErrors(Object.keys(mapped).length ? mapped : { detail: apiErrorMessage(e) });
    }
  }

  const input = (k: FieldKey, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label}>
      <input className="ce-input" value={String(form[k])} onChange={set(k)} aria-invalid={!!errors[k]}
        style={errors[k] ? { borderColor: "rgba(239,68,68,0.7)" } : undefined} {...props} />
      {errors[k] && <span style={{ display: "block", fontSize: 11, color: "#FCA5A5", marginTop: 4 }}>{errors[k]}</span>}
    </Field>
  );
  const select = (k: FieldKey, label: string, options: [string, string | undefined][]) => (
    <Field label={label}>
      <select className="ce-input" value={String(form[k])} onChange={set(k)} aria-invalid={!!errors[k]}>
        {options.map(([v, l]) => <option key={v} value={v}>{l ?? v}</option>)}
      </select>
      {errors[k] && <span style={{ display: "block", fontSize: 11, color: "#FCA5A5", marginTop: 4 }}>{errors[k]}</span>}
    </Field>
  );
  const grid2 = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 } as const;
  const section = (t: string) => <div style={{ fontSize: 11, fontWeight: 700, color: "var(--blue-400)", textTransform: "uppercase", letterSpacing: 0.8, margin: "6px 0 -2px" }}>{t}</div>;

  return (
    <Modal title={`Edit ${student.full_name}`} onClose={onClose}>
      <ErrorBox message={errors.detail ?? null} />
      <div style={{ display: "grid", gap: 12 }}>
        {section("Name & personal")}
        <div style={grid2}>
          {input("first_name", "First name")}{input("second_name", "Second name")}
          {input("third_name", "Third name")}{input("last_name", "Last name")}
        </div>
        <div style={grid2}>
          {input("age", "Age", { type: "number", min: 10, max: 30 })}
          {select("gender", "Gender", Object.entries(GENDERS))}
          {select("nationality", "Nationality", nationalities.map((n) => [String(n.id), n.name_ar]))}
          {select("governorate", "Governorate", governorates.map((g) => [String(g.id), g.name_ar]))}
        </div>

        {section("Contact")}
        {input("personal_phone", "Student phone (login)", { dir: "ltr", inputMode: "tel" })}
        {loginChanged && (
          <p style={{ fontSize: 12, color: "#FCD34D", marginTop: -6 }}>
            {t("students.thisIsTheStudentS")}
          </p>
        )}
        <div style={grid2}>
          {input("father_phone", "Father's phone", { dir: "ltr", inputMode: "tel" })}
          {input("mother_phone", "Mother's phone", { dir: "ltr", inputMode: "tel" })}
        </div>
        <div style={grid2}>
          {input("email", "Email (optional)", { type: "email", dir: "ltr" })}
          {input("guardian_occupation", "Guardian occupation")}
          {select("preferred_contact_day", "Preferred contact day", Object.entries(DAYS))}
          {select("preferred_contact_time", "Preferred contact time", slots.map((slot) => [String(slot.id), currentLanguage() === "ar" ? slot.label_ar : (slot.label_en || slot.label_ar)]))}
        </div>

        {section("Academic")}
        <div style={grid2}>
          {select("academic_grade", "Grade", Object.entries(GRADES))}
          {select("education_system", "Education system", systems.map((e) => [String(e.id), e.name_ar]))}
        </div>
        {input("school_name", "School name")}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button className="btn-secondary" onClick={onClose} disabled={isLoading}>{t("students.cancel")}</button>
          <WriteAction><button className="btn-primary" onClick={save} disabled={isLoading}>{isLoading ? "Saving…" : "Save changes"}</button></WriteAction>
        </div>
      </div>
    </Modal>
  );
}

/* ── Suspend dialog ───────────────────────────────────────── */
function SuspendDialog({
  student, onClose, onConfirm, loading,
}: {
  student: Student; onClose: () => void; onConfirm: (reason: string) => void; loading: boolean;
}) {
  const [reason, setReason] = useState("");
  return (
    <Modal title={`Suspend ${student.full_name}?`} onClose={onClose}>
      <p style={{ fontSize: 12, color: "var(--text-300)", marginBottom: 14, lineHeight: 1.6 }}>
        {t("students.theStudentWillBeSigned")}
      </p>
      <Field label={t("students.reasonOptionalInternal")}>
        <textarea
          className="ce-input"
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("students.eGUnpaidInstallmentPolicy")}
          style={{ resize: "vertical" }}
          autoFocus
        />
      </Field>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
        <button className="btn-secondary" onClick={onClose} disabled={loading}>{t("students.cancel")}</button>
        <WriteAction><button className="btn-danger" onClick={() => onConfirm(reason)} disabled={loading}>
          <Ban size={13} /> {loading ? "Suspending…" : "Suspend student"}
        </button></WriteAction>
      </div>
    </Modal>
  );
}

const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";

function mediaUrl(path: string | null | undefined) {
  if (!path) return null;
  if (path.startsWith("http")) return path;
  return `${API_URL}${path.startsWith("/") ? "" : "/"}${path}`;
}

/* ── Document image card ──────────────────────────────────── */
function DocImage({ label, src }: { label: string; src: string | null }) {
  const url = mediaUrl(src);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 10, fontWeight: 700, color: "#4A6480", textTransform: "uppercase", letterSpacing: 0.8 }}>
        {label}
      </div>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer"
          style={{ display: "block", borderRadius: 8, overflow: "hidden", border: "1px solid #1A2E48", textDecoration: "none" }}>
          <img
            src={url}
            alt={label}
            style={{ width: "100%", height: 130, objectFit: "cover", display: "block", background: "#0A1422" }}
            onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
          />
          <div style={{ padding: "6px 10px", fontSize: 10, color: "#3A8FE0", background: "#0F1E34" }}>
            {t("students.openFullSize")}
          </div>
        </a>
      ) : (
        <div style={{
          height: 100, borderRadius: 8, border: "1px dashed #1A2E48",
          display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
          gap: 6, color: "#2E5080",
        }}>
          <FileImage size={20} style={{ opacity: 0.4 }} />
          <span style={{ fontSize: 11 }}>{t("students.notUploaded")}</span>
        </div>
      )}
    </div>
  );
}

/* ── Detail field row ────────────────────────────────────── */
function DetailRow({ label, value }: { label: string; value?: string | number | null }) {
  if (!value && value !== 0) return null;
  return (
    <div style={{ display: "flex", gap: 10, padding: "8px 0", borderBottom: "1px solid #1A2E48" }}>
      <span style={{ fontSize: 11, color: "#4A6480", minWidth: 130, flexShrink: 0 }}>{label}</span>
      <span style={{ fontSize: 12, color: "#EDF2FA" }}>{value}</span>
    </div>
  );
}

/* ── Student detail panel ─────────────────────────────────── */
function StudentDetailPanel({
  student,
  onClose,
  actions,
  onEdit,
}: {
  student: Student;
  onClose: () => void;
  actions: StudentActions;
  /** undefined when the staff user may not edit students */
  onEdit?: () => void;
}) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 50, display: "flex" }}>
      {/* Backdrop */}
      <div style={{ flex: 1, background: "rgba(0,0,0,0.65)", backdropFilter: "blur(4px)" }} onClick={onClose} />

      {/* Panel */}
      <div style={{
        width: 520, height: "100%", overflowY: "auto",
        background: "#0C1728", borderInlineStart: "1px solid #1A2E48",
        display: "flex", flexDirection: "column",
      }}>
        {/* Header */}
        <div style={{
          padding: "20px 20px 16px", borderBottom: "1px solid #1A2E48",
          position: "sticky", top: 0, background: "#0C1728", zIndex: 1,
        }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div style={{
                width: 46, height: 46, borderRadius: 12, flexShrink: 0,
                background: "linear-gradient(135deg, #1A5FA0, #0E3D75)",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 17, fontWeight: 700, color: "white",
                boxShadow: "0 0 16px rgba(26,95,160,0.35)",
              }}>
                {student.first_name?.[0] ?? "?"}
              </div>
              <div>
                <h2 style={{ fontSize: 15, fontFamily: "'Marion', Georgia, serif", fontWeight: 700, color: "#EDF2FA" }}>
                  {student.full_name}
                </h2>
                <div style={{ fontSize: 11, color: "#4A6480", marginTop: 3, fontFamily: "monospace" }}>
                  {student.phone_number}
                </div>
              </div>
            </div>
            <button
              onClick={onClose}
              className="btn-secondary"
              style={{ padding: "6px 10px", fontSize: 12, flexShrink: 0 }}
            >
              <X size={13} />
            </button>
          </div>

          {/* Status + actions */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
            <StatusBadge student={student} style={{ fontSize: 11 }} />
            <ActionButtons student={student} actions={actions} size="md" />
            {onEdit && (
              <WriteAction><button className="btn-secondary" style={{ padding: "7px 16px", fontSize: 12 }} onClick={onEdit}>
                <Pencil size={13} /> {t("students.editDetails")}
              </button></WriteAction>
            )}
            <ProfileLink userId={student.user} />
          </div>

          {student.is_suspended && (
            <div style={{
              marginTop: 12, padding: "10px 12px", borderRadius: 10, fontSize: 12, lineHeight: 1.6,
              background: "rgba(239,68,68,0.10)", border: "1px solid rgba(239,68,68,0.25)", color: "#FCA5A5",
            }}>
              {student.suspended_at ? t("students.suspendedOn", { date: formatDate(student.suspended_at) }) : `${t("students.suspended")}.`}
              {student.suspension_reason ? <> {t("students.reason")}{" "}<span style={{ color: "#EDF2FA" }}>{student.suspension_reason}</span></> : ` ${t("students.noReason")}`}
            </div>
          )}
        </div>

        <div style={{ padding: "20px" }}>

          {/* Personal info */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <User size={13} style={{ color: "#3A8FE0" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#3A8FE0", textTransform: "uppercase", letterSpacing: 0.8 }}>
                {t("students.personalInformation")}
              </span>
            </div>
            <DetailRow label={t("students.fullName")} value={student.full_name} />
            <DetailRow label={t("students.age")} value={student.age} />
            <DetailRow label={t("students.gender")} value={GENDERS[student.gender] ?? student.gender} />
            <DetailRow label={t("students.nationality")} value={student.nationality_name} />
            <DetailRow label={t("students.governorate")} value={student.governorate_name} />
            <DetailRow label={t("students.guardianOccupation")} value={student.guardian_occupation} />
            <DetailRow label={t("students.registered")} value={formatDate(student.created_at)} />
            {student.approved_at && <DetailRow label={t("students.approvedAt")} value={formatDate(student.approved_at)} />}
          </div>

          {/* Contact info */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <Phone size={13} style={{ color: "#10B981" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#10B981", textTransform: "uppercase", letterSpacing: 0.8 }}>
                {t("students.contactNumbers")}
              </span>
            </div>
            <DetailRow label={t("students.accountPhone")} value={student.phone_number} />
            <DetailRow label={t("students.personalPhone")} value={student.personal_phone} />
            <DetailRow label={t("students.fatherSPhone")} value={student.father_phone} />
            <DetailRow label={t("students.motherSPhone")} value={student.mother_phone} />
            <DetailRow label={t("students.email")} value={student.email} />
            <DetailRow label={t("students.preferredContactDay")} value={DAYS[student.preferred_contact_day ?? ""] ?? student.preferred_contact_day} />
            <DetailRow label={t("students.preferredContactTime")} value={student.contact_time_label} />
          </div>

          {/* Academic info */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <BookOpen size={13} style={{ color: "#C99020" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#C99020", textTransform: "uppercase", letterSpacing: 0.8 }}>
                {t("students.academicInformation")}
              </span>
            </div>
            <DetailRow label={t("students.academicGrade")} value={GRADES[student.academic_grade] ?? student.academic_grade} />
            <DetailRow label={t("students.schoolName")} value={student.school_name} />
            <DetailRow label={t("students.educationSystem")} value={student.education_system_name} />
          </div>

          {/* Government documents */}
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
              <MapPin size={13} style={{ color: "#A78BFA" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#A78BFA", textTransform: "uppercase", letterSpacing: 0.8 }}>
                {t("students.governmentDocuments")}
              </span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <DocImage label={t("students.birthCertificate")} src={student.birth_certificate} />
              <DocImage label={t("students.nationalIdCard")} src={student.national_id_card} />
              <DocImage label={t("students.residencePermit")} src={student.residence_permit} />
              <DocImage label={t("students.originalNationalityDoc")} src={student.original_nationality_doc} />
              <DocImage label={t("students.passportCopy")} src={student.passport_copy} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Student row ──────────────────────────────────────────── */
function StudentRow({
  student,
  onClick,
  actions,
}: {
  student: Student;
  onClick: () => void;
  actions: StudentActions;
}) {
  return (
    <div
      className="ce-row"
      style={{ display: "grid", gridTemplateColumns: "auto 1fr auto auto auto auto", alignItems: "center", gap: 16, cursor: "pointer" }}
      onClick={onClick}
    >
      {/* Avatar */}
      <div style={{
        width: 36, height: 36, borderRadius: 10, flexShrink: 0,
        background: "linear-gradient(135deg, #1A5FA0, #0E3D75)",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 13, fontWeight: 700, color: "white",
      }}>
        {student.first_name?.[0] ?? "?"}
      </div>

      {/* Info */}
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 500, color: "#EDF2FA", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {student.full_name}
        </div>
        <div style={{ fontSize: 11, color: "#4A6480", fontFamily: "monospace" }}>{student.phone_number || student.personal_phone}</div>
      </div>

      {/* Grade */}
      <div style={{ fontSize: 11, color: "#8FA8CC", whiteSpace: "nowrap" }}>{student.academic_grade}</div>

      {/* Status */}
      <StatusBadge student={student} />

      {/* Date */}
      <div style={{ fontSize: 11, color: "#2E5080", whiteSpace: "nowrap" }}>{formatDate(student.created_at)}</div>

      {/* Quick actions */}
      <div style={{ display: "flex", gap: 6, minWidth: 120, justifyContent: "flex-end" }} onClick={(e) => e.stopPropagation()}>
        <ActionButtons student={student} actions={actions} size="sm" />
      </div>
    </div>
  );
}

/* ── Main page ────────────────────────────────────────────── */
type Tab = "all" | StudentStatus | "other";

const TRACK_LABEL: Record<PendingStudent["track"], string> = { SCHOOL: "Secondary school", IG: "IG / International", ADULT: "Adult learner" };

/* ── IG & adult registrations awaiting approval ──────────────── */
function OtherTracksPending() {
  const [page, setPage] = usePage();
  const { data, isLoading } = useGetPendingTracksPageQuery({ page, tracks: "IG,ADULT" });
  const [decide, { isLoading: deciding }] = useDecidePendingMutation();
  const { can } = usePermissions();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const rows = data?.results ?? [];

  async function act(r: PendingStudent, decision: "approve" | "reject") {
    if (decision === "reject" && !(await confirm({
      title: `Reject ${r.name}?`, message: t("students.theRegistrationIsDeclinedAnd"), tone: "danger", confirmLabel: t("students.reject"),
    }))) return;
    setError(null);
    try { await decide({ track: r.track, id: r.id, decision }).unwrap(); } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <div className="ce-card" style={{ overflow: "hidden" }}>
      <div style={{ padding: "12px 20px", borderBottom: "1px solid #1A2E48", fontSize: 12, color: "#8FA8CC" }}>
        {t("students.igAndAdultLearnerRegistrations")}
      </div>
      <div style={{ padding: "0 20px" }}><ErrorBox message={error} /></div>
      {isLoading && <div style={{ padding: 32, textAlign: "center", color: "#4A6480" }}>{t("students.loading")}</div>}
      {!isLoading && rows.length === 0 && <div style={{ padding: 32, textAlign: "center", color: "#4A6480" }}>{t("students.noPendingIgOrAdult")}</div>}
      {rows.map((r) => (
        <div key={`${r.track}-${r.id}`} className="ce-row" style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 20px" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, color: "#EDF2FA" }}>{r.name}</div>
            <div style={{ fontSize: 11, color: "#4A6480", fontFamily: "monospace" }}>{r.phone}</div>
          </div>
          <span className="badge badge-blue">{TRACK_LABEL[r.track]}</span>
          <span style={{ fontSize: 11, color: "#2E5080" }}>{formatDate(r.created_at)}</span>
          {can(r.track === "IG" ? "students.change_igstudent" : "students.change_adultlearner") && <>
            <WriteAction><button className="btn-primary" style={{ padding: "5px 10px", fontSize: 11 }} disabled={deciding} onClick={() => act(r, "approve")}>
              <CheckCircle2 size={12} /> {t("students.approve")}
            </button></WriteAction>
            <WriteAction><button className="btn-danger" style={{ padding: "5px 10px", fontSize: 11 }} disabled={deciding} onClick={() => act(r, "reject")}>
              <XCircle size={12} /> {t("students.reject")}
            </button></WriteAction>
          </>}
        </div>
      ))}
      {data && <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("students.registrations")} />}
    </div>
  );
}

/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned Students list for 'v2', the current
 * one otherwise. Until the server config answers, a loading line: never the current screen first and then the new one.
 */
export function StudentsPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><Empty>{t("students.loading")}</Empty></div>;
  if (version === "v2") return <StudentsV2 />;
  return <StudentsV1 />;
}

function StudentsV1() {
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Student | null>(null);

  const confirm = useConfirm();
  const [suspending, setSuspending] = useState<Student | null>(null);
  const [editing, setEditing] = useState<Student | null>(null);
  const canEdit = useCan("students.change_generalsecondarystudent");
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading } = useGetStudentsQuery({
    page, search: search || undefined, status: tab === "all" || tab === "other" ? undefined : tab,
  }, { skip: tab === "other" });
  // page 1 is enough: the paginated response carries the total count
  const { data: otherPendingPage } = useGetPendingTracksPageQuery({ page: 1, tracks: "IG,ADULT" });
  const otherPending = otherPendingPage?.count ?? 0;
  const [approve] = useApproveStudentMutation();
  const [reject] = useRejectStudentMutation();
  const [suspend, { isLoading: suspendLoading }] = useSuspendStudentMutation();
  const [unsuspend] = useUnsuspendStudentMutation();

  const tabs: { key: Tab; label: string }[] = [
    { key: "all", label: t("students.allStudents") },
    { key: "pending", label: t("students.pending") },
    { key: "approved", label: t("students.approved") },
    { key: "suspended", label: t("students.suspended") },
    { key: "other", label: `IG & Adult pending${otherPending ? ` (${otherPending})` : ""}` },
  ];

  async function run(p: { unwrap: () => Promise<unknown> }) {
    setError(null);
    try {
      return await p.unwrap();
    } catch (e) {
      setError(apiErrorMessage(e));
      return undefined;
    }
  }

  async function handleApprove(s: Student) {
    if ((await run(approve(s.id))) !== undefined && selected?.id === s.id) {
      setSelected({ ...s, is_approved: true, status: "approved" });
    }
  }

  async function handleReject(s: Student) {
    if (!(await confirm({ title: `Reject ${s.full_name}?`, message: t("students.theRegistrationIsDeclinedAnd"), tone: "danger", confirmLabel: t("students.reject") }))) return;
    await run(reject(s.id));
    if (selected?.id === s.id) setSelected(null);
  }

  async function handleSuspend(s: Student, reason: string) {
    const updated = (await run(suspend({ id: s.id, reason }))) as Student | undefined;
    setSuspending(null);
    if (updated && selected?.id === s.id) setSelected(updated);
  }

  async function handleUnsuspend(s: Student) {
    if (!(await confirm({ title: `Reactivate ${s.full_name}?`, message: t("students.theyWillBeAbleTo"), confirmLabel: t("students.reactivate") }))) return;
    const updated = (await run(unsuspend(s.id))) as Student | undefined;
    if (updated && selected?.id === s.id) setSelected(updated);
  }

  const actionsFor = (s: Student): StudentActions => ({
    onApprove: () => handleApprove(s),
    onReject: () => handleReject(s),
    onSuspend: () => setSuspending(s),
    onUnsuspend: () => handleUnsuspend(s),
  });

  return (
    <div>
      <TopBar title={t("students.students")} subtitle={t("students.reviewRegistrationsDocumentsAndAccount")} />
      <div style={{ padding: "28px" }}>

        {/* Filters */}
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20, flexWrap: "wrap" }}>
          <div style={{ display: "flex", borderRadius: 10, border: "1px solid #1A2E48", overflow: "hidden" }}>
            {tabs.map(({ key, label }) => (
              <button
                key={key}
                onClick={() => { setTab(key); setPage(1); }}
                style={{
                  padding: "8px 16px", fontSize: 12, fontWeight: 600, border: "none",
                  cursor: "pointer", fontFamily: "'Alexandria', sans-serif",
                  background: tab === key ? "linear-gradient(135deg, #1A5FA0, #0E3D75)" : "transparent",
                  color: tab === key ? "white" : "#4A6480",
                  transition: "all 0.2s",
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ position: "relative", flex: 1, maxWidth: 320 }}>
            <Search size={13} style={{ position: "absolute", insetInlineStart: 12, top: "50%", transform: "translateY(-50%)", color: "#4A6480" }} />
            <input
              className="ce-input"
              style={{ paddingInlineStart: 34 }}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder={t("students.searchByNameOrPhone")}
            />
          </div>

          {data && (
            <span style={{ fontSize: 12, color: "#4A6480", marginInlineStart: "auto" }}>{data.count} {t("students.students2")}</span>
          )}
        </div>

        <ErrorBox message={error} />

        {tab === "other" ? <OtherTracksPending /> : <>
        {/* Table */}
        <div className="ce-card" style={{ overflow: "hidden" }}>
          <div style={{
            display: "grid", gridTemplateColumns: "auto 1fr auto auto auto auto",
            gap: 16, padding: "10px 20px", borderBottom: "1px solid #1A2E48",
            fontSize: 10, fontWeight: 700, color: "#2E5080", textTransform: "uppercase", letterSpacing: 0.8,
          }}>
            <div />
            <div>{t("students.student")}</div>
            <div>{t("students.grade")}</div>
            <div>{t("students.status")}</div>
            <div>{t("students.joined")}</div>
            <div>{t("students.actions")}</div>
          </div>

          {isLoading ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "#4A6480" }}>
              {t("students.loadingStudents")}
            </div>
          ) : !data?.results?.length ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "#4A6480" }}>
              <GraduationCap size={32} style={{ margin: "0 auto 12px", opacity: 0.3, display: "block" }} />
              {t("students.noStudentsFound")}
            </div>
          ) : data.results.map((s) => (
            <StudentRow
              key={s.id}
              student={s}
              onClick={() => setSelected(s)}
              actions={actionsFor(s)}
            />
          ))}

          {data && <Pager page={page} total={data.count} onChange={setPage} label={t("students.students2")} />}
        </div>
        </>}
      </div>

      {selected && (
        <StudentDetailPanel
          student={selected}
          onClose={() => setSelected(null)}
          actions={actionsFor(selected)}
          onEdit={canEdit ? () => setEditing(selected) : undefined}
        />
      )}

      {editing && (
        <EditStudentDialog
          student={editing}
          onClose={() => setEditing(null)}
          onSaved={(s) => { setEditing(null); setSelected(s); }}
        />
      )}

      {suspending && (
        <SuspendDialog
          student={suspending}
          loading={suspendLoading}
          onClose={() => setSuspending(null)}
          onConfirm={(reason) => handleSuspend(suspending, reason)}
        />
      )}
    </div>
  );
}
