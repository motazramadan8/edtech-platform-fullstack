import { t } from "@/i18n";

/** The seeded roles, keyed by their server names (data); a label is read when asked, in the dashboard language. */
const LABELS: Record<string, () => string> = {
  Administrator: () => t("staff.roleNames.administrator"),
  "Content Manager": () => t("staff.roleNames.contentManager"),
  Teacher: () => t("staff.roleNames.teacher"),
  "Student Affairs": () => t("staff.roleNames.studentAffairs"),
  Sales: () => t("staff.roleNames.sales"),
};

/** A role's name in the dashboard language; a custom role keeps the name staff gave it. */
export function roleLabel(name: string): string {
  return LABELS[name]?.() ?? name;
}
