/**
 * The students tab of the redesigned course builder: the same enrollment list, grant and revoke calls, with the
 * same per-action permissions, as the current EnrollmentsPanel (CourseBuilderPage.tsx). The page shows the tab
 * only with payments.view_enrollment, where the current page shows the panel.
 */
import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { t, uiLocale } from "@/i18n";
import { useConfirm } from "@/lib/confirm";
import { PAGE_SIZE, usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { useGetEnrollmentsQuery, useGrantEnrollmentMutation, useRevokeEnrollmentMutation } from "@/services/coursesApi";
import { apiErrorMessage } from "@/services/libraryApi";
import type { Course } from "@/types";
import { formatMoney } from "@/lib/money";
import { INPUT } from "./styles";
import { Alert, Btn, Card, CardTitle, Chip, Muted, Status } from "./ui";

export function StudentsTab({ course }: { course: Course }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = usePage(search);
  const { data, isLoading } = useGetEnrollmentsQuery({ course: course.id, search: search || undefined, page });
  const rows = data?.results ?? [];
  const [grant, { isLoading: granting }] = useGrantEnrollmentMutation();
  const { can } = usePermissions();
  const [revoke] = useRevokeEnrollmentMutation();
  const confirm = useConfirm();
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const pages = Math.max(1, Math.ceil((data?.count ?? 0) / PAGE_SIZE));
  const current = data?.page ?? page;

  async function onGrant() {
    setError(null); setMsg(null);
    if (!phone.trim()) { setError(t("courseBuilder.enterTheStudentSPhone")); return; }
    try {
      const e = await grant({ course: course.id, phone: phone.trim() }).unwrap();
      setPhone("");
      setMsg(t("courseBuilderV2.granted", { name: e.student_name || e.user_phone, course: course.title }));
    } catch (e) { setError(apiErrorMessage(e).replace(/^phone: /, "")); }
  }

  async function onRevoke(e: (typeof rows)[number]) {
    const paid = e.source === "PURCHASE";
    const ok = await confirm({
      title: t("courseBuilderV2.revokeTitle", { name: e.student_name || e.user_phone }),
      message: paid ? t("courseBuilderV2.revokePaid", { order: e.order ?? "—" }) : t("courseBuilderV2.revokeFree", { course: course.title }),
      confirmLabel: t("courseBuilder.revokeAccess"), tone: "danger",
    });
    if (!ok) return;
    try { await revoke(e.id).unwrap(); } catch (err) { setError(apiErrorMessage(err)); }
  }

  const tone = (source: string) => (source === "PURCHASE" ? "good" : source === "ADMIN" ? "accent" : "neutral") as "good" | "accent" | "neutral";

  return (
    <Card>
      <CardTitle>{t("courseBuilderV2.enrolled", { count: data?.count ?? 0 })}</CardTitle>
      <div className="flex flex-col gap-4 p-5">
        <Alert message={error} />
        <Status>{msg}</Status>
        <div className="flex flex-wrap gap-2">
          {can("payments.add_enrollment") && <>
            <input className={`${INPUT} min-w-52 flex-1`} dir="ltr" inputMode="tel" placeholder={t("courseBuilder.studentPhoneEG01012345678")}
              value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onGrant()} aria-label={t("courseBuilder.studentPhone")} />
            <Btn tone="primary" disabled={granting} onClick={onGrant}><Plus size={15} aria-hidden="true" /> {granting ? t("courseBuilderV2.granting") : t("courseBuilderV2.grant")}</Btn>
          </>}
          <input className={`${INPUT} min-w-48 flex-1`} placeholder={t("courseBuilder.searchEnrolled")} value={search}
            onChange={(e) => setSearch(e.target.value)} aria-label={t("courseBuilder.searchEnrolledStudents")} />
        </div>
        <Muted>
          {course.price && Number(course.price) > 0
            ? t("courseBuilderV2.grantNotePaid", { price: formatMoney(course.price) })
            : t("courseBuilderV2.grantNoteFree")}
        </Muted>
        {isLoading && <Muted>{t("courseBuilder.loading")}</Muted>}
        {!isLoading && rows.length === 0 && <Muted className="py-6 text-center">{search ? t("courseBuilderV2.noMatch") : t("courseBuilderV2.noStudents")}</Muted>}
        {rows.length > 0 && (
          <ul className="m-0 flex list-none flex-col divide-y divide-ui-line p-0">
            {rows.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <span className="min-w-0 flex-1 text-sm text-ui-ink">
                  {e.student_name || "—"} <span className="ms-1 font-mono text-xs text-ui-ink-muted" dir="ltr">{e.user_phone}</span>
                </span>
                <Chip tone={tone(e.source)}>{e.source_display}</Chip>
                <span className="text-xs text-ui-ink-muted">{new Date(e.created_at).toLocaleDateString(uiLocale())}</span>
                {can("payments.delete_enrollment") && (
                  <Btn size="icon" tone="danger" aria-label={t("courseBuilder.revokeAccess")} title={t("courseBuilder.revokeAccess")} onClick={() => onRevoke(e)}><Trash2 size={14} /></Btn>
                )}
              </li>
            ))}
          </ul>
        )}
        {pages > 1 && (
          <nav aria-label={t("pagination.pagination")} className="flex items-center justify-end gap-2 text-[13px] text-ui-ink-muted">
            <Btn size="icon" disabled={current <= 1} onClick={() => setPage(current - 1)} aria-label={t("courseBuilderV2.prevPage")}><ChevronLeft size={15} className="rtl:rotate-180" /></Btn>
            <span>{t("courseBuilderV2.pageOf", { page: current, pages })}</span>
            <Btn size="icon" disabled={current >= pages} onClick={() => setPage(current + 1)} aria-label={t("courseBuilderV2.nextPage")}><ChevronRight size={15} className="rtl:rotate-180" /></Btn>
          </nav>
        )}
      </div>
    </Card>
  );
}
