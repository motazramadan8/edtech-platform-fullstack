/**
 * The redesigned Students list and approval queue (wave 4 G1, docs/design/redesign.md §3.2), drawn for
 * staff_ui_v2 = 'v2' by StudentsPage. The same requests, filters and actions as the current page (StudentsPage.tsx):
 * the students list (page, search, status), the IG / adult queue (page 1 for its count, then its own pages),
 * approve, reject (after a confirm), suspend (with a reason), reactivate (after a confirm) and edit. Every action
 * keeps its permission (`students.change_generalsecondarystudent`, `students.change_igstudent`,
 * `students.change_adultlearner`); the route keeps its `students` area.
 */
import { useState } from "react";
import { CheckCircle2, GraduationCap, Inbox, XCircle } from "lucide-react";
import { StaffSurface } from "@/components/StaffSurface";
import { Alert, Btn, Chip, SearchInput, StaffTopBar, Table, TablePager, Tabs, type Column } from "@/components/kit/ui";
import { EmptyState } from "@/components/kit/list";
import { t } from "@/i18n";
import { useConfirm } from "@/lib/confirm";
import { pageSizeParam, usePage, usePageSize } from "@/lib/pagination";
import { useCan, usePermissions } from "@/lib/permissions";
import { formatDate } from "@/lib/utils";
import { apiErrorMessage } from "@/services/libraryApi";
import {
  useApproveStudentMutation, useDecidePendingMutation, useGetPendingTracksPageQuery, useGetStudentsQuery,
  useRejectStudentMutation, useSuspendStudentMutation, useUnsuspendStudentMutation,
} from "@/services/studentsApi";
import type { PendingStudent, Student, StudentStatus } from "@/types";
import { GRADES, initial, label, TRACKS } from "./labels";
import { EditStudentDialog, SuspendDialog } from "./StudentDialogs";
import { ActionButtons, StatusChip, StudentInspector, type StudentActions } from "./StudentInspector";
import { WriteAction } from "@/components/WriteAction";

type Tab = "all" | StudentStatus | "other";

/* ── IG & adult registrations awaiting approval (the current OtherTracksPending, on the kit) ─────────── */
function OtherTracksQueue() {
  const [page, setPage] = usePage();
  const { data, isLoading } = useGetPendingTracksPageQuery({ page, tracks: "IG,ADULT" });
  const [decide, { isLoading: deciding }] = useDecidePendingMutation();
  const { can } = usePermissions();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const rows = data?.results ?? [];

  async function act(r: PendingStudent, decision: "approve" | "reject") {
    if (decision === "reject" && !(await confirm({
      title: t("studentsV2.rejectTitle", { name: r.name }), message: t("students.theRegistrationIsDeclinedAnd"), tone: "danger", confirmLabel: t("students.reject"),
    }))) return;
    setError(null);
    try { await decide({ track: r.track, id: r.id, decision }).unwrap(); } catch (e) { setError(apiErrorMessage(e)); }
  }

  const columns: Column<PendingStudent>[] = [
    { key: "name", header: t("students.student"), cell: (r) => (
      <div className="min-w-0">
        <div className="font-semibold"><bdi>{r.name}</bdi></div>
        <div dir="ltr" className="text-start font-mono text-xs text-ui-ink-muted">{r.phone}</div>
      </div>
    ) },
    { key: "track", header: t("studentsV2.track"), cell: (r) => <Chip tone="primary">{TRACKS[r.track]()}</Chip> },
    { key: "date", header: t("students.joined"), cell: (r) => <bdi className="whitespace-nowrap text-ui-ink-muted">{formatDate(r.created_at)}</bdi> },
    { key: "actions", header: <span className="sr-only">{t("students.actions")}</span>, align: "end", cell: (r) =>
      can(r.track === "IG" ? "students.change_igstudent" : "students.change_adultlearner") ? (
        <div className="flex flex-wrap justify-end gap-2">
          <WriteAction><Btn tone="primary" size="sm" disabled={deciding} onClick={() => act(r, "approve")}><CheckCircle2 size={14} aria-hidden="true" /> {t("students.approve")}</Btn></WriteAction>
          <WriteAction><Btn tone="danger" size="sm" disabled={deciding} onClick={() => act(r, "reject")}><XCircle size={14} aria-hidden="true" /> {t("students.reject")}</Btn></WriteAction>
        </div>
      ) : null },
  ];

  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[13px] text-ui-ink-muted">{t("students.igAndAdultLearnerRegistrations")}</p>
      <Alert message={error} />
      <Table caption={t("students.igAndAdultLearnerRegistrations")} columns={columns} rows={isLoading ? [] : rows}
        rowKey={(r) => `${r.track}-${r.id}`} stickyHeader
        empty={isLoading ? t("students.loading") : <EmptyState icon={<Inbox size={20} />} title={t("students.noPendingIgOrAdult")} />} />
      {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} />}
    </div>
  );
}

export function StudentsV2() {
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [pageSize, setPageSize] = usePageSize();
  const [page, setPage] = usePage(`${tab}|${search}|${pageSize}`);
  const [selected, setSelected] = useState<Student | null>(null);

  const confirm = useConfirm();
  const [suspending, setSuspending] = useState<Student | null>(null);
  const [editing, setEditing] = useState<Student | null>(null);
  const canEdit = useCan("students.change_generalsecondarystudent");
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading, isFetching } = useGetStudentsQuery({
    page, page_size: pageSizeParam(pageSize), search: search || undefined, status: tab === "all" || tab === "other" ? undefined : tab,
  }, { skip: tab === "other" });
  // page 1 is enough: the paginated response carries the total count
  const { data: otherPendingPage } = useGetPendingTracksPageQuery({ page: 1, tracks: "IG,ADULT" });
  const otherPending = otherPendingPage?.count ?? 0;
  const [approve] = useApproveStudentMutation();
  const [reject] = useRejectStudentMutation();
  const [suspend, { isLoading: suspendLoading }] = useSuspendStudentMutation();
  const [unsuspend] = useUnsuspendStudentMutation();

  const tabs = [
    { id: "all" as const, label: t("students.allStudents") },
    { id: "pending" as const, label: t("studentsV2.waitingApproval") },
    { id: "approved" as const, label: t("students.approved") },
    { id: "suspended" as const, label: t("students.suspended") },
    { id: "other" as const, label: t("studentsV2.otherTracksWaiting"), count: otherPending || undefined },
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
    if (!(await confirm({ title: t("studentsV2.rejectTitle", { name: s.full_name }), message: t("students.theRegistrationIsDeclinedAnd"), tone: "danger", confirmLabel: t("students.reject") }))) return;
    await run(reject(s.id));
    if (selected?.id === s.id) setSelected(null);
  }

  async function handleSuspend(s: Student, reason: string) {
    const updated = (await run(suspend({ id: s.id, reason }))) as Student | undefined;
    setSuspending(null);
    if (updated && selected?.id === s.id) setSelected(updated);
  }

  async function handleUnsuspend(s: Student) {
    if (!(await confirm({ title: t("studentsV2.reactivateTitle", { name: s.full_name }), message: t("students.theyWillBeAbleTo"), confirmLabel: t("students.reactivate") }))) return;
    const updated = (await run(unsuspend(s.id))) as Student | undefined;
    if (updated && selected?.id === s.id) setSelected(updated);
  }

  const actionsFor = (s: Student): StudentActions => ({
    onApprove: () => handleApprove(s),
    onReject: () => handleReject(s),
    onSuspend: () => setSuspending(s),
    onUnsuspend: () => handleUnsuspend(s),
  });

  const columns: Column<Student>[] = [
    { key: "student", header: t("students.student"), cell: (s) => (
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-ui-tint-primary text-[13px] font-bold text-ui-primary-ink">
          {initial(s.first_name)}
        </span>
        <div className="min-w-0">
          <div className="truncate font-semibold"><bdi>{s.full_name}</bdi></div>
          <div dir="ltr" className="text-start font-mono text-xs text-ui-ink-muted">{s.phone_number || s.personal_phone}</div>
        </div>
      </div>
    ) },
    { key: "grade", header: t("students.grade"), cell: (s) => <span className="text-ui-ink-soft xl:whitespace-nowrap">{label(GRADES, s.academic_grade)}</span> },
    { key: "status", header: t("students.status"), cell: (s) => <StatusChip student={s} /> },
    { key: "joined", header: t("students.joined"), cell: (s) => <bdi className="whitespace-nowrap text-ui-ink-muted">{formatDate(s.created_at)}</bdi> },
    { key: "actions", header: <span className="sr-only">{t("students.actions")}</span>, align: "end", cell: (s) => (
      // the row opens the panel; its buttons act on their own
      <div className="flex flex-wrap justify-end gap-2" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <ActionButtons student={s} actions={actionsFor(s)} size="sm" />
      </div>
    ) },
  ];

  const searching = !!search.trim();
  const empty = isLoading ? t("students.loadingStudents") : (
    <EmptyState icon={<GraduationCap size={20} />}
      title={tab === "pending" && !searching ? t("studentsV2.queueEmpty") : t("students.noStudentsFound")}
      hint={searching ? t("studentsV2.noMatchHint") : undefined}
      action={searching ? <Btn size="sm" onClick={() => setSearch("")}>{t("studentsV2.clearSearch")}</Btn> : undefined} />
  );

  return (
    <StaffSurface className="flex flex-1 flex-col" >
      <div data-screen="students-v2" className="flex flex-1 flex-col">
        <StaffTopBar title={t("students.students")} eyebrow={t("students.reviewRegistrationsDocumentsAndAccount")} />
        <div className="flex flex-col gap-4 p-5 lg:p-7">
          <div className="flex flex-wrap items-center gap-3">
            <Tabs label={t("studentsV2.filterByStatus")} tabs={tabs} value={tab} onChange={setTab} />
            {tab !== "other" && (
              <SearchInput label={t("students.searchByNameOrPhone")} className="w-full max-w-80" value={search} onChange={(e) => setSearch(e.target.value)} />
            )}
            {tab !== "other" && data && (
              <span className="ms-auto text-[13px] tabular-nums text-ui-ink-muted" aria-live="polite">
                {t("studentsV2.count", { count: data.count })}{isFetching && !isLoading ? " …" : ""}
              </span>
            )}
          </div>

          <Alert message={error} />

          {tab === "other" ? <OtherTracksQueue /> : (
            <>
              <Table caption={t("students.students")} columns={columns} rows={isLoading ? [] : data?.results ?? []}
                rowKey={(s) => s.id} onRowClick={setSelected} selectedKey={selected?.id ?? null} rowLabel={(s) => s.full_name}
                stickyHeader empty={empty} />
              {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} busy={isFetching}
                pageSize={pageSize} onPageSizeChange={setPageSize} />}
            </>
          )}
        </div>

        {selected && (
          <StudentInspector student={selected} onClose={() => setSelected(null)} actions={actionsFor(selected)}
            onEdit={canEdit ? () => setEditing(selected) : undefined} />
        )}
        {editing && (
          <EditStudentDialog student={editing} onClose={() => setEditing(null)} onSaved={(s) => { setEditing(null); setSelected(s); }} />
        )}
        {suspending && (
          <SuspendDialog student={suspending} loading={suspendLoading} onClose={() => setSuspending(null)}
            onConfirm={(reason) => handleSuspend(suspending, reason)} />
        )}
      </div>
    </StaffSurface>
  );
}
