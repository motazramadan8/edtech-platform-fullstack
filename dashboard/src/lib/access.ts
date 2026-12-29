/**
 * What each dashboard area needs. UI gating only — the server enforces every rule
 * (core.permissions.StaffPermission). An area is visible when the user holds ANY of its
 * permissions; `manageStaff` areas need `can_manage_staff`.
 */
import { t } from "@/i18n";

export interface StaffMe {
  id: number;
  full_name?: string;
  is_superuser: boolean;
  can_manage_staff: boolean;
  roles: string[];
  permissions: string[];
}

export interface AreaRule {
  anyOf?: string[];
  manageStaff?: boolean;
}

export const AREAS = {
  overview: {},
  courses: { anyOf: ["courses.view_course"] },
  library: { anyOf: ["courses.view_coursemodule", "courses.view_lecture", "courses.view_document", "courses.view_assessment"] },
  questionBank: { anyOf: ["courses.view_question"] },
  /** Sidebar entry: grading (attempts) and/or managing exams. */
  exams: { anyOf: ["courses.view_assessmentattempt", "courses.view_assessment"] },
  examReview: { anyOf: ["courses.view_assessmentattempt"] },
  examManage: { anyOf: ["courses.view_assessment"] },
  students: { anyOf: ["students.view_generalsecondarystudent", "students.view_igstudent", "students.view_adultlearner"] },
  /** Per-student profile; each section is further gated by the server (see StudentProfile.permissions). */
  studentProfile: {
    anyOf: ["students.view_generalsecondarystudent", "students.view_igstudent", "students.view_adultlearner",
      "courses.view_assessmentattempt", "students.view_studentnote"],
  },
  /** AI Speaking Reviewer minutes page (ai_speaking): reading needs the course view permission, writing courses.change_course. */
  speaking: { anyOf: ["courses.view_course"] },
  orders: { anyOf: ["payments.view_order"] },
  staff: { manageStaff: true },
  reports: {
    anyOf: ["tracking.view_behaviorsession", "tracking.view_behaviorevent", "courses.view_assessmentattempt",
      "courses.view_course", "students.view_generalsecondarystudent", "students.view_igstudent", "students.view_adultlearner"],
  },
  behavior: { anyOf: ["tracking.view_behaviorsession", "tracking.view_behaviorevent"] },
  settings: {
    anyOf: ["settings_app.view_nationality", "settings_app.view_governorate", "settings_app.view_educationsystem",
      "settings_app.view_contacttimeslot", "settings_app.view_englishlevel", "settings_app.view_notecategory",
      "courses.view_questiontopic"],
  },
} satisfies Record<string, AreaRule>;

export type Area = keyof typeof AREAS;

export function hasPerm(me: StaffMe | undefined, perm: string): boolean {
  if (!me) return false;
  return me.is_superuser || me.permissions.includes("*") || me.permissions.includes(perm);
}

export function canAccess(me: StaffMe | undefined, rule: AreaRule): boolean {
  if (!me) return false;
  if (me.is_superuser) return true;
  if (rule.manageStaff && !me.can_manage_staff) return false;
  if (rule.anyOf && !rule.anyOf.some((p) => hasPerm(me, p))) return false;
  return true;
}

/** True when the API refused because the account has no role (403 with code "no_role"). */
export function isNoRoleError(err: unknown): boolean {
  const e = err as { status?: number; data?: { code?: string } } | undefined;
  return e?.status === 403 && e.data?.code === "no_role";
}

/** True when the API refused because the service is paused (403 with code "service_suspended", core.suspension). */
export function isSuspendedError(err: unknown): boolean {
  const e = err as { status?: number; data?: { code?: string } } | undefined;
  return e?.status === 403 && e.data?.code === "service_suspended";
}

export const NO_ROLE_NOTICE = t("access.noRole");

/** One-shot message shown on the login page after we sign the user out (survives the reload). */
export const LOGIN_NOTICE_KEY = "dashboard_login_notice";
