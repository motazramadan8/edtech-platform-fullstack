import { useState } from "react";
import { Search, CheckCircle2, XCircle, GraduationCap, ChevronLeft, ChevronRight, FileImage, User, Phone, MapPin, BookOpen, X } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { useGetStudentsQuery, useApproveStudentMutation, useRejectStudentMutation } from "@/services/studentsApi";
import { formatDate } from "@/lib/utils";
import type { Student } from "@/types";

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
  onApprove,
  onReject,
}: {
  student: Student;
  onClose: () => void;
  onApprove: () => void;
  onReject: () => void;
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
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14 }}>
            <span className={`badge ${student.is_approved ? "badge-green" : "badge-amber"}`} style={{ fontSize: 11 }}>
              {student.is_approved ? "Approved" : "Pending Review"}
            </span>
            {!student.is_approved && (
              <>
                <button className="btn-primary" style={{ padding: "7px 16px", fontSize: 12 }} onClick={onApprove}>
                  <CheckCircle2 size={13} /> Approve
                </button>
                <button className="btn-danger" style={{ padding: "7px 16px", fontSize: 12 }} onClick={onReject}>
                  <XCircle size={13} /> Reject
                </button>
              </>
            )}
          </div>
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
            <DetailRow label="Gender" value={student.gender} />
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
            <DetailRow label="Preferred Contact Day" value={student.preferred_contact_day} />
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
            <DetailRow label="Academic Grade" value={student.academic_grade} />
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
  onApprove,
  onReject,
}: {
  student: Student;
  onClick: () => void;
  onApprove: () => void;
  onReject: () => void;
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
      <span className={`badge ${student.is_approved ? "badge-green" : "badge-amber"}`}>
        {student.is_approved ? "Approved" : "Pending"}
      </span>

      {/* Date */}
      <div style={{ fontSize: 11, color: "#2E5080", whiteSpace: "nowrap" }}>{formatDate(student.created_at)}</div>

      {/* Quick actions */}
      {!student.is_approved ? (
        <div style={{ display: "flex", gap: 6 }} onClick={(e) => e.stopPropagation()}>
          <button className="btn-primary" style={{ padding: "5px 10px", fontSize: 11 }} onClick={onApprove}>
            <CheckCircle2 size={12} /> Approve
          </button>
          <button className="btn-danger" style={{ padding: "5px 10px", fontSize: 11 }} onClick={onReject}>
            <XCircle size={12} /> Reject
          </button>
        </div>
      ) : (
        <div style={{ width: 120 }} />
      )}
    </div>
  );
}

/* ── Main page ────────────────────────────────────────────── */
type Tab = "all" | "pending" | "approved";

export function StudentsPage() {
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Student | null>(null);

  const approved = tab === "all" ? undefined : tab === "approved";
  const { data, isLoading } = useGetStudentsQuery({ page, search: search || undefined, approved });
  const [approve] = useApproveStudentMutation();
  const [reject] = useRejectStudentMutation();

  const tabs: { key: Tab; label: string }[] = [
    { key: "all", label: "All Students" },
    { key: "pending", label: "Pending" },
    { key: "approved", label: "Approved" },
  ];

  function handleApprove(s: Student) {
    approve(s.id);
    if (selected?.id === s.id) setSelected({ ...s, is_approved: true });
  }

  function handleReject(s: Student) {
    if (!confirm(`Reject ${s.full_name}?`)) return;
    reject(s.id);
    if (selected?.id === s.id) setSelected(null);
  }

  return (
    <div>
      <TopBar title="Students" subtitle="Review registrations and government documents" />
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
              onApprove={() => handleApprove(s)}
              onReject={() => handleReject(s)}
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
      </div>

      {selected && (
        <StudentDetailPanel
          student={selected}
          onClose={() => setSelected(null)}
          onApprove={() => handleApprove(selected)}
          onReject={() => handleReject(selected)}
        />
      )}
    </div>
  );
}
