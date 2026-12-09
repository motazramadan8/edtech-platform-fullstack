/**
 * The redesigned Students screen's dialogs: edit a student's details, suspend a student. The same requests and rules
 * as the current dialogs (StudentsPage.tsx): required fields, only the changed fields sent, the server's field errors
 * shown under their fields.
 */
import { useState, type ChangeEvent } from "react";
import { Ban } from "lucide-react";
import { Alert, Btn, Field, Input, Select, Textarea } from "@/components/kit/ui";
import { Dialog, Notice } from "@/components/kit/list";
import { currentLanguage, t } from "@/i18n";
import { apiErrorMessage } from "@/services/libraryApi";
import { useUpdateStudentMutation } from "@/services/studentsApi";
import {
  useGetContactSlotsQuery, useGetEducationSystemsQuery, useGetGovernoratesQuery, useGetNationalitiesQuery,
} from "@/services/settingsApi";
import type { Student } from "@/types";
import { DAYS, GENDERS, GRADES } from "./labels";
import { WriteAction } from "@/components/WriteAction";

type EditForm = Pick<Student,
  "first_name" | "second_name" | "third_name" | "last_name" | "gender" | "personal_phone" | "father_phone" |
  "mother_phone" | "guardian_occupation" | "academic_grade" | "school_name" | "preferred_contact_day"> & {
  age: string; email: string; nationality: string; governorate: string; education_system: string; preferred_contact_time: string;
};
type FieldKey = keyof EditForm;

const REQUIRED: FieldKey[] = ["first_name", "second_name", "third_name", "last_name", "age", "personal_phone",
  "father_phone", "mother_phone", "school_name", "guardian_occupation"];
const NUMERIC: FieldKey[] = ["nationality", "governorate", "education_system", "preferred_contact_time", "age"];

export function EditStudentDialog({ student, onClose, onSaved }: { student: Student; onClose: () => void; onSaved: (s: Student) => void }) {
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

  const set = (k: FieldKey) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: undefined, detail: undefined }));
  };
  const loginChanged = form.personal_phone.replace(/\s/g, "") !== (student.personal_phone ?? "");

  async function save() {
    const missing = Object.fromEntries(REQUIRED.filter((k) => !String(form[k]).trim()).map((k) => [k, t("studentsV2.required")]));
    if (Object.keys(missing).length) { setErrors(missing); return; }
    // send only what changed
    const initial: Record<string, unknown> = { ...student, age: student.age != null ? String(student.age) : "" };
    const body: Record<string, unknown> = {};
    (Object.keys(form) as FieldKey[]).forEach((k) => {
      const v = form[k];
      if (String(v) !== String(initial[k] ?? "")) body[k] = NUMERIC.includes(k) ? (v === "" ? null : Number(v)) : v;
    });
    if (!Object.keys(body).length) { onClose(); return; }
    try {
      onSaved(await update({ id: student.id, ...body } as never).unwrap());
    } catch (e) {
      const data = (e as { data?: Record<string, unknown> }).data ?? {};
      const mapped: Record<string, string> = {};
      Object.entries(data).forEach(([k, v]) => { mapped[k] = Array.isArray(v) ? String(v[0]) : String(v); });
      setErrors(Object.keys(mapped).length ? mapped : { detail: apiErrorMessage(e) });
    }
  }

  const input = (k: FieldKey, labelText: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={labelText} error={errors[k]}>
      <Input value={String(form[k])} onChange={set(k)} aria-invalid={!!errors[k]} {...props} />
    </Field>
  );
  const select = (k: FieldKey, labelText: string, options: [string, string | undefined][]) => (
    <Field label={labelText} error={errors[k]}>
      <Select value={String(form[k])} onChange={set(k)} aria-invalid={!!errors[k]}>
        {options.map(([v, l]) => <option key={v} value={v}>{l ?? v}</option>)}
      </Select>
    </Field>
  );
  const opts = (m: Record<string, () => string>) => Object.entries(m).map(([v, l]) => [v, l()] as [string, string]);
  const grid = "grid gap-3 sm:grid-cols-2";
  const section = (s: string) => <h3 className="m-0 mt-1 text-xs font-bold text-ui-primary-ink">{s}</h3>;

  return (
    <Dialog title={t("studentsV2.editTitle", { name: student.full_name })} onClose={onClose} width={680}
      footer={<>
        <Btn onClick={onClose} disabled={isLoading}>{t("students.cancel")}</Btn>
        <WriteAction><Btn tone="primary" onClick={save} disabled={isLoading}>{isLoading ? t("studentsV2.saving") : t("studentsV2.saveChanges")}</Btn></WriteAction>
      </>}>
      <Alert message={errors.detail ?? null} />
      <div className="grid gap-3">
        {section(t("studentsV2.namePersonal"))}
        <div className={grid}>
          {input("first_name", t("studentsV2.firstName"))}{input("second_name", t("studentsV2.secondName"))}
          {input("third_name", t("studentsV2.thirdName"))}{input("last_name", t("studentsV2.lastName"))}
          {input("age", t("students.age"), { type: "number", min: 10, max: 30 })}
          {select("gender", t("students.gender"), opts(GENDERS))}
          {select("nationality", t("students.nationality"), nationalities.map((n) => [String(n.id), n.name_ar]))}
          {select("governorate", t("students.governorate"), governorates.map((g) => [String(g.id), g.name_ar]))}
        </div>

        {section(t("students.contactNumbers"))}
        {input("personal_phone", t("studentsV2.loginPhone"), { dir: "ltr", inputMode: "tel" })}
        {loginChanged && <Notice tone="warn">{t("students.thisIsTheStudentS")}</Notice>}
        <div className={grid}>
          {input("father_phone", t("students.fatherSPhone"), { dir: "ltr", inputMode: "tel" })}
          {input("mother_phone", t("students.motherSPhone"), { dir: "ltr", inputMode: "tel" })}
          {input("email", t("studentsV2.emailOptional"), { type: "email", dir: "ltr" })}
          {input("guardian_occupation", t("students.guardianOccupation"))}
          {select("preferred_contact_day", t("students.preferredContactDay"), opts(DAYS))}
          {select("preferred_contact_time", t("students.preferredContactTime"),
            slots.map((slot) => [String(slot.id), currentLanguage() === "ar" ? slot.label_ar : (slot.label_en || slot.label_ar)]))}
        </div>

        {section(t("students.academicInformation"))}
        <div className={grid}>
          {select("academic_grade", t("students.grade"), opts(GRADES))}
          {select("education_system", t("students.educationSystem"), systems.map((e) => [String(e.id), e.name_ar]))}
        </div>
        {input("school_name", t("students.schoolName"))}
      </div>
    </Dialog>
  );
}

export function SuspendDialog({ student, onClose, onConfirm, loading }: {
  student: Student; onClose: () => void; onConfirm: (reason: string) => void; loading: boolean;
}) {
  const [reason, setReason] = useState("");
  return (
    <Dialog title={t("studentsV2.suspendTitle", { name: student.full_name })} onClose={onClose}
      footer={<>
        <Btn onClick={onClose} disabled={loading}>{t("students.cancel")}</Btn>
        <WriteAction><Btn tone="danger" onClick={() => onConfirm(reason)} disabled={loading}>
          <Ban size={14} aria-hidden="true" /> {loading ? t("studentsV2.suspending") : t("studentsV2.suspendStudent")}
        </Btn></WriteAction>
      </>}>
      <p className="m-0 text-[13px] leading-relaxed text-ui-ink-soft">{t("students.theStudentWillBeSigned")}</p>
      <Field label={t("students.reasonOptionalInternal")}>
        <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("students.eGUnpaidInstallmentPolicy")} />
      </Field>
    </Dialog>
  );
}
