import { useState } from "react";
import { Search, CheckCircle2, XCircle, GraduationCap, ChevronLeft, ChevronRight, FileImage, User, Phone, MapPin, BookOpen, X, Ban, RotateCcw, Pencil } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { ErrorBox, Field, Modal } from "@/components/lib/ui";
import {
  useGetStudentsQuery, useApproveStudentMutation, useRejectStudentMutation,
  useSuspendStudentMutation, useUnsuspendStudentMutation, useUpdateStudentMutation,
  useGetPendingAllTracksQuery, useDecidePendingMutation,
} from "@/services/studentsApi";
import {
  useGetContactSlotsQuery, useGetEducationSystemsQuery, useGetGovernoratesQuery, useGetNationalitiesQuery,
} from "@/services/settingsApi";
import { useCan } from "@/lib/permissions";
import { apiErrorMessage } from "@/services/libraryApi";
import { formatDate } from "@/lib/utils";
import type { PendingStudent, Student, StudentStatus } from "@/types";
import { useConfirm } from "@/lib/confirm";

const STATUS_BADGE: Record<StudentStatus, { cls: string; label: string }> = {
  pending: { cls: "badge-amber", label: "Pending Review" },
  approved: { cls: "badge-green", label: "Approved" },
  suspended: { cls: "badge-red", label: "Suspended" },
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
  const st = studentStatus(student);
  const pad = size === "sm" ? { padding: "5px 10px", fontSize: 11 } : { padding: "7px 16px", fontSize: 12 };
  const icon = size === "sm" ? 12 : 13;
  return (
    <>
      {st === "pending" && (
        <>
          <button className="btn-primary" style={pad} onClick={actions.onApprove}>
            <CheckCircle2 size={icon} /> Approve
          </button>
          <button className="btn-danger" style={pad} onClick={actions.onReject}>
            <XCircle size={icon} /> Reject
          </button>
        </>
      )}
      {st === "approved" && (
        <button className="btn-danger" style={pad} onClick={actions.onSuspend} title="Block this student from logging in">
          <Ban size={icon} /> Suspend
        </button>
      )}
      {st === "suspended" && (
        <button className="btn-secondary" style={pad} onClick={actions.onUnsuspend} title="Restore this student's access">
          <RotateCcw size={icon} /> Reactivate
        </button>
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
            This is the student's login number — they will need to sign in with the new number.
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
          {select("preferred_contact_time", "Preferred contact time", slots.map((t) => [String(t.id), t.label_ar]))}
        </div>

        {section("Academic")}
        <div style={grid2}>
          {select("academic_grade", "Grade", Object.entries(GRADES))}
          {select("education_system", "Education system", systems.map((e) => [String(e.id), e.name_ar]))}
        </div>
        {input("school_name", "School name")}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button className="btn-secondary" onClick={onClose} disabled={isLoading}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={isLoading}>{isLoading ? "Saving…" : "Save changes"}</button>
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
        The student will be signed out immediately and won't be able to log in until you reactivate the account.
        Their approval, enrollments and progress are kept.
      </p>
      <Field label="Reason (optional, internal)">
        <textarea
          className="ce-input"
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. unpaid installment, policy violation…"
          style={{ resize: "vertical" }}
          autoFocus
        />
      </Field>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
        <button className="btn-secondary" onClick={onClose} disabled={loading}>Cancel</button>
        <button className="btn-danger" onClick={() => onConfirm(reason)} disabled={loading}>
          <Ban size={13} /> {loading ? "Suspending…" : "Suspend student"}
        </button>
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
            Open full size ↗
          </div>
        </a>
      ) : (
        <div style={{
          height: 100, borderRadius: 8, border: "1px dashed #1A2E48",
          display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
          gap: 6, color: "#2E5080",
        }}>
          <FileImage size={20} style={{ opacity: 0.4 }} />
          <span style={{ fontSize: 11 }}>Not uploaded</span>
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
        background: "#0C1728", borderLeft: "1px solid #1A2E48",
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
              <button className="btn-secondary" style={{ padding: "7px 16px", fontSize: 12 }} onClick={onEdit}>
                <Pencil size={13} /> Edit details
              </button>
            )}
          </div>

          {student.is_suspended && (
            <div style={{
              marginTop: 12, padding: "10px 12px", borderRadius: 10, fontSize: 12, lineHeight: 1.6,
              background: "rgba(239,68,68,0.10)", border: "1px solid rgba(239,68,68,0.25)", color: "#FCA5A5",
            }}>
              Suspended{student.suspended_at ? ` on ${formatDate(student.suspended_at)}` : ""}.
              {student.suspension_reason ? <> Reason: <span style={{ color: "#EDF2FA" }}>{student.suspension_reason}</span></> : " No reason recorded."}
            </div>
          )}
        </div>

        <div style={{ padding: "20px" }}>

          {/* Personal info */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <User size={13} style={{ color: "#3A8FE0" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#3A8FE0", textTransform: "uppercase", letterSpacing: 0.8 }}>
                Personal Information
              </span>
            </div>
            <DetailRow label="Full Name" value={student.full_name} />
            <DetailRow label="Age" value={student.age} />
            <DetailRow label="Gender" value={GENDERS[student.gender] ?? student.gender} />
            <DetailRow label="Nationality" value={student.nationality_name} />
            <DetailRow label="Governorate" value={student.governorate_name} />
            <DetailRow label="Guardian Occupation" value={student.guardian_occupation} />
            <DetailRow label="Registered" value={formatDate(student.created_at)} />
            {student.approved_at && <DetailRow label="Approved At" value={formatDate(student.approved_at)} />}
          </div>

          {/* Contact info */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <Phone size={13} style={{ color: "#10B981" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#10B981", textTransform: "uppercase", letterSpacing: 0.8 }}>
                Contact Numbers
              </span>
            </div>
            <DetailRow label="Account Phone" value={student.phone_number} />
            <DetailRow label="Personal Phone" value={student.personal_phone} />
            <DetailRow label="Father's Phone" value={student.father_phone} />
            <DetailRow label="Mother's Phone" value={student.mother_phone} />
            <DetailRow label="Email" value={student.email} />
            <DetailRow label="Preferred Contact Day" value={DAYS[student.preferred_contact_day ?? ""] ?? student.preferred_contact_day} />
            <DetailRow label="Preferred Contact Time" value={student.contact_time_label} />
          </div>

          {/* Academic info */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <BookOpen size={13} style={{ color: "#C99020" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#C99020", textTransform: "uppercase", letterSpacing: 0.8 }}>
                Academic Information
              </span>
            </div>
            <DetailRow label="Academic Grade" value={GRADES[student.academic_grade] ?? student.academic_grade} />
            <DetailRow label="School Name" value={student.school_name} />
            <DetailRow label="Education System" value={student.education_system_name} />
          </div>

          {/* Government documents */}
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
              <MapPin size={13} style={{ color: "#A78BFA" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#A78BFA", textTransform: "uppercase", letterSpacing: 0.8 }}>
                Government Documents
              </span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <DocImage label="Birth Certificate" src={student.birth_certificate} />
              <DocImage label="National ID Card" src={student.national_id_card} />
              <DocImage label="Residence Permit" src={student.residence_permit} />
              <DocImage label="Original Nationality Doc" src={student.original_nationality_doc} />
              <DocImage label="Passport Copy" src={student.passport_copy} />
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
  const { data = [], isLoading } = useGetPendingAllTracksQuery();
  const [decide, { isLoading: deciding }] = useDecidePendingMutation();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const rows = data.filter((r) => r.track !== "SCHOOL");

  async function act(r: PendingStudent, decision: "approve" | "reject") {
    if (decision === "reject" && !(await confirm({
      title: `Reject ${r.name}?`, message: "The registration is declined and the account stays inactive.", tone: "danger", confirmLabel: "Reject",
    }))) return;
    setError(null);
    try { await decide({ track: r.track, id: r.id, decision }).unwrap(); } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <div className="ce-card" style={{ overflow: "hidden" }}>
      <div style={{ padding: "12px 20px", borderBottom: "1px solid #1A2E48", fontSize: 12, color: "#8FA8CC" }}>
        IG and adult-learner registrations awaiting approval. (Secondary-school students are in the other tabs.)
      </div>
      <div style={{ padding: "0 20px" }}><ErrorBox message={error} /></div>
      {isLoading && <div style={{ padding: 32, textAlign: "center", color: "#4A6480" }}>Loading…</div>}
      {!isLoading && rows.length === 0 && <div style={{ padding: 32, textAlign: "center", color: "#4A6480" }}>No pending IG or adult registrations.</div>}
      {rows.map((r) => (
        <div key={`${r.track}-${r.id}`} className="ce-row" style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 20px" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, color: "#EDF2FA" }}>{r.name}</div>
            <div style={{ fontSize: 11, color: "#4A6480", fontFamily: "monospace" }}>{r.phone}</div>
          </div>
          <span className="badge badge-blue">{TRACK_LABEL[r.track]}</span>
          <span style={{ fontSize: 11, color: "#2E5080" }}>{formatDate(r.created_at)}</span>
          <button className="btn-primary" style={{ padding: "5px 10px", fontSize: 11 }} disabled={deciding} onClick={() => act(r, "approve")}>
            <CheckCircle2 size={12} /> Approve
          </button>
          <button className="btn-danger" style={{ padding: "5px 10px", fontSize: 11 }} disabled={deciding} onClick={() => act(r, "reject")}>
            <XCircle size={12} /> Reject
          </button>
        </div>
      ))}
    </div>
  );
}

export function StudentsPage() {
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
  const { data: allPending = [] } = useGetPendingAllTracksQuery();
  const otherPending = allPending.filter((r) => r.track !== "SCHOOL").length;
  const [approve] = useApproveStudentMutation();
  const [reject] = useRejectStudentMutation();
  const [suspend, { isLoading: suspendLoading }] = useSuspendStudentMutation();
  const [unsuspend] = useUnsuspendStudentMutation();

  const tabs: { key: Tab; label: string }[] = [
    { key: "all", label: "All Students" },
    { key: "pending", label: "Pending" },
    { key: "approved", label: "Approved" },
    { key: "suspended", label: "Suspended" },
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
    if (!(await confirm({ title: `Reject ${s.full_name}?`, message: "The registration is declined and the account stays inactive.", tone: "danger", confirmLabel: "Reject" }))) return;
    await run(reject(s.id));
    if (selected?.id === s.id) setSelected(null);
  }

  async function handleSuspend(s: Student, reason: string) {
    const updated = (await run(suspend({ id: s.id, reason }))) as Student | undefined;
    setSuspending(null);
    if (updated && selected?.id === s.id) setSelected(updated);
  }

  async function handleUnsuspend(s: Student) {
    if (!(await confirm({ title: `Reactivate ${s.full_name}?`, message: "They will be able to log in again with their existing password.", confirmLabel: "Reactivate" }))) return;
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
      <TopBar title="Students" subtitle="Review registrations, documents and account access" />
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
            <Search size={13} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "#4A6480" }} />
            <input
              className="ce-input"
              style={{ paddingLeft: 34 }}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search by name or phone..."
            />
          </div>

          {data && (
            <span style={{ fontSize: 12, color: "#4A6480", marginLeft: "auto" }}>{data.count} students</span>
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
            <div>Student</div>
            <div>Grade</div>
            <div>Status</div>
            <div>Joined</div>
            <div>Actions</div>
          </div>

          {isLoading ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "#4A6480" }}>
              Loading students...
            </div>
          ) : !data?.results?.length ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "#4A6480" }}>
              <GraduationCap size={32} style={{ margin: "0 auto 12px", opacity: 0.3, display: "block" }} />
              No students found
            </div>
          ) : data.results.map((s) => (
            <StudentRow
              key={s.id}
              student={s}
              onClick={() => setSelected(s)}
              actions={actionsFor(s)}
            />
          ))}

          {/* Pagination */}
          {data && data.count > 20 && (
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "12px 20px", borderTop: "1px solid #1A2E48",
            }}>
              <span style={{ fontSize: 11, color: "#4A6480" }}>Page {page} · {data.count} total</span>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn-secondary" disabled={!data.previous} onClick={() => setPage(page - 1)} style={{ padding: "6px 12px", fontSize: 11 }}>
                  <ChevronLeft size={12} /> Prev
                </button>
                <button className="btn-secondary" disabled={!data.next} onClick={() => setPage(page + 1)} style={{ padding: "6px 12px", fontSize: 11 }}>
                  Next <ChevronRight size={12} />
                </button>
              </div>
            </div>
          )}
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
