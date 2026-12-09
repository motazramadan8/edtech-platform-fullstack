/**
 * The redesigned Students list's side panel for one student: status and actions, details and documents. The same
 * fields, actions and rules as the current panel (StudentsPage.tsx, StudentDetailPanel): approve / reject / suspend /
 * reactivate need `students.change_generalsecondarystudent`, edit needs the same, the full profile needs the
 * studentProfile area.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Ban, CheckCircle2, FileImage, Pencil, RotateCcw, User, XCircle } from "lucide-react";
import { btnClass } from "@/components/kit/styles";
import { Btn, Chip, InspectorPanel } from "@/components/kit/ui";
import { Notice } from "@/components/kit/list";
import { t } from "@/i18n";
import { usePermissions } from "@/lib/permissions";
import { cn, formatDate } from "@/lib/utils";
import { Z } from "@/lib/layers";
import { Overlay } from "@/components/OverlayLayer";
import type { Student } from "@/types";
import { DAYS, GENDERS, GRADES, initial, label, mediaUrl, STATUS, studentStatus } from "./labels";
import { WriteAction } from "@/components/WriteAction";

export interface StudentActions {
  onApprove: () => void;
  onReject: () => void;
  onSuspend: () => void;
  onUnsuspend: () => void;
}

/** The buttons for a student in its current status (the same rule as the current list). */
export function ActionButtons({ student, actions, size }: { student: Student; actions: StudentActions; size: "sm" | "md" }) {
  const { can } = usePermissions();
  const st = studentStatus(student);
  if (!can("students.change_generalsecondarystudent")) return null; // approve / reject / suspend need "change"
  const icon = size === "sm" ? 14 : 15;
  return (
    <>
      {st === "pending" && (
        <>
          <WriteAction><Btn tone="primary" size={size} onClick={actions.onApprove}><CheckCircle2 size={icon} aria-hidden="true" /> {t("students.approve")}</Btn></WriteAction>
          <WriteAction><Btn tone="danger" size={size} onClick={actions.onReject}><XCircle size={icon} aria-hidden="true" /> {t("students.reject")}</Btn></WriteAction>
        </>
      )}
      {st === "approved" && (
        <WriteAction><Btn tone="danger" size={size} onClick={actions.onSuspend} title={t("students.blockThisStudentFromLogging")}>
          <Ban size={icon} aria-hidden="true" /> {t("students.suspend")}
        </Btn></WriteAction>
      )}
      {st === "suspended" && (
        <WriteAction><Btn size={size} onClick={actions.onUnsuspend} title={t("students.restoreThisStudentSAccess")}>
          <RotateCcw size={icon} aria-hidden="true" /> {t("students.reactivate")}
        </Btn></WriteAction>
      )}
    </>
  );
}

export function StatusChip({ student }: { student: Student }) {
  const s = STATUS[studentStatus(student)];
  return <Chip tone={s.tone} dot>{s.label()}</Chip>;
}

/** Opens the full student profile when the role allows it. */
export function ProfileLink({ userId }: { userId: number | null | undefined }) {
  const { canArea } = usePermissions();
  if (!userId || !canArea("studentProfile")) return null;
  return (
    <Link to={`/students/${userId}/profile`} className={btnClass("tint", "md")}>
      <User size={15} aria-hidden="true" /> {t("studentProfile.openFullProfile")}
    </Link>
  );
}

function Rows({ title, rows }: { title: string; rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, v]) => v || v === 0);
  if (!shown.length) return null;
  return (
    <section className="flex flex-col gap-1">
      <h3 className="m-0 mb-1 text-xs font-bold text-ui-primary-ink">{title}</h3>
      <dl className="m-0 divide-y divide-ui-line">
        {shown.map(([k, v]) => (
          <div key={k} className="flex gap-3 py-2 text-[13px]">
            <dt className="w-36 shrink-0 text-ui-ink-muted">{k}</dt>
            <dd className="m-0 min-w-0 break-words text-ui-ink"><bdi>{v}</bdi></dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** One government document: its picture (opens full size) or "not uploaded". */
function DocImage({ title, src }: { title: string; src: string | null }) {
  const url = mediaUrl(src);
  return (
    <figure className="m-0 flex flex-col gap-1.5">
      <figcaption className="text-xs font-semibold text-ui-ink-soft">{title}</figcaption>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl border border-ui-line no-underline">
          <img src={url} alt={title} className="block h-32 w-full bg-ui-sunken object-cover"
            onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
          <span className="block bg-ui-sunken px-2.5 py-1.5 text-xs text-ui-primary-ink">{t("students.openFullSize")}</span>
        </a>
      ) : (
        <div className="flex h-24 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-ui-line-strong text-ui-ink-muted">
          <FileImage size={18} aria-hidden="true" />
          <span className="text-xs">{t("students.notUploaded")}</span>
        </div>
      )}
    </figure>
  );
}

export function StudentInspector({ student, onClose, actions, onEdit }: {
  student: Student;
  onClose: () => void;
  actions: StudentActions;
  /** undefined when the staff member may not edit students */
  onEdit?: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    // Escape closes the panel, unless another modal sits on top (a kit dialog, or the shared confirm prompt, an
    // alertdialog): that one closes first, on its own Escape handling
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector('[aria-modal="true"]:not([data-drawer])')) close.current(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.(); // back to the row the panel was opened from
    };
  }, []);

  return (
    <Overlay>
      <div className={cn("fixed inset-0 flex justify-end", Z.drawer)}>
        <div className="flex-1 bg-black/45" onClick={onClose} aria-hidden="true" />
        <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" data-drawer aria-label={student.full_name}
          data-testid="students-v2-inspector"
          className="h-full w-full max-w-[520px] overflow-y-auto bg-ui-page p-3 outline-none">
          <InspectorPanel title={student.full_name} onClose={onClose} className="min-h-full">
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-xl bg-ui-primary text-lg font-bold text-ui-on-primary">
                {initial(student.first_name)}
              </span>
              <div className="min-w-0">
                <div dir="ltr" className="text-start font-mono text-[13px] text-ui-ink-soft">{student.phone_number}</div>
                <div className="mt-1"><StatusChip student={student} /></div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <ActionButtons student={student} actions={actions} size="md" />
              {onEdit && <WriteAction><Btn onClick={onEdit}><Pencil size={15} aria-hidden="true" /> {t("students.editDetails")}</Btn></WriteAction>}
              <ProfileLink userId={student.user} />
            </div>
            {student.is_suspended && (
              <Notice tone="bad">
                {student.suspended_at ? t("studentsV2.suspendedOn", { date: formatDate(student.suspended_at) }) : t("students.suspended")}
                {" "}{student.suspension_reason ? <>{t("students.reason")} <bdi className="text-ui-ink">{student.suspension_reason}</bdi></> : t("studentsV2.noReason")}
              </Notice>
            )}

            <Rows title={t("students.personalInformation")} rows={[
              [t("students.fullName"), student.full_name],
              [t("students.age"), student.age],
              [t("students.gender"), label(GENDERS, student.gender)],
              [t("students.nationality"), student.nationality_name],
              [t("students.governorate"), student.governorate_name],
              [t("students.guardianOccupation"), student.guardian_occupation],
              [t("students.registered"), formatDate(student.created_at)],
              [t("students.approvedAt"), student.approved_at ? formatDate(student.approved_at) : null],
            ]} />
            <Rows title={t("students.contactNumbers")} rows={[
              [t("students.accountPhone"), student.phone_number],
              [t("students.personalPhone"), student.personal_phone],
              [t("students.fatherSPhone"), student.father_phone],
              [t("students.motherSPhone"), student.mother_phone],
              [t("students.email"), student.email],
              [t("students.preferredContactDay"), label(DAYS, student.preferred_contact_day)],
              [t("students.preferredContactTime"), student.contact_time_label],
            ]} />
            <Rows title={t("students.academicInformation")} rows={[
              [t("students.academicGrade"), label(GRADES, student.academic_grade)],
              [t("students.schoolName"), student.school_name],
              [t("students.educationSystem"), student.education_system_name],
            ]} />

            <section className="flex flex-col gap-2">
              <h3 className="m-0 text-xs font-bold text-ui-primary-ink">{t("students.governmentDocuments")}</h3>
              <div className="grid grid-cols-2 gap-3">
                <DocImage title={t("students.birthCertificate")} src={student.birth_certificate} />
                <DocImage title={t("students.nationalIdCard")} src={student.national_id_card} />
                <DocImage title={t("students.residencePermit")} src={student.residence_permit} />
                <DocImage title={t("students.originalNationalityDoc")} src={student.original_nationality_doc} />
                <DocImage title={t("students.passportCopy")} src={student.passport_copy} />
              </div>
            </section>
          </InspectorPanel>
        </div>
      </div>
    </Overlay>
  );
}
