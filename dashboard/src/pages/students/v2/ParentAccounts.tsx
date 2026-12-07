/**
 * The student's parent accounts, on the redesigned profile. Its own component on purpose: the owner's decision
 * (docs/design/redesign.md §8.1) is that with `parent_portal` off the profile hides this section. That gating is not
 * built yet, so today it shows exactly when the current profile shows it (contact allowed, at least one parent);
 * the future check goes where the profile draws this component, nowhere else.
 */
import { Chip } from "@/components/kit/ui";
import { t } from "@/i18n";
import { formatDate } from "@/lib/academic";
import type { StudentProfile } from "@/services/academicApi";

export function ParentAccounts({ parents }: { parents: StudentProfile["parents"] }) {
  if (!parents?.length) return null;
  return (
    <section data-section="parents" aria-label={t("studentProfile.parentAccounts")} className="flex flex-col gap-2 border-t border-ui-line pt-4">
      <h3 className="m-0 text-xs font-bold text-ui-ink-muted">{t("studentProfile.parentAccounts")}</h3>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {parents.map((par) => (
          <li key={par.phone} className="flex flex-wrap items-center gap-3 text-[13px] text-ui-ink-soft">
            <Chip>{par.relation}</Chip>
            <span dir="ltr">{par.phone}</span>
            <span className="text-ui-ink-muted">{t("studentProfile.lastLogin")}: {formatDate(par.last_login)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
