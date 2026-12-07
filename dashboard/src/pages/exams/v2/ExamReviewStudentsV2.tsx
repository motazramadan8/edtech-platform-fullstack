/**
 * The redesigned grading list (/exams/review, docs/design/redesign.md §3.2 row 4), shown for staff_ui_v2 = 'v2'
 * only (ExamReviewStudentsPage picks it): the students with submitted exams in a kit table, with the same status
 * filter, search and pages as the current list, and the same single request (getReviewStudents).
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { GraduationCap } from "lucide-react";
import { t } from "@/i18n";
import { formatDate } from "@/lib/academic";
import { usePage } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { StaffSurface } from "@/components/StaffSurface";
import { FOCUS } from "@/components/kit/styles";
import { Alert, Btn, Chip, Muted, SearchInput, StaffTopBar, Table, TablePager, type Column } from "@/components/kit/ui";
import { useGetReviewStudentsQuery, type ReviewStudent } from "@/services/academicApi";
import { ExamsTabsV2 } from "./ExamsTabsV2";
import { PctChip } from "./chips";

const STATUS_FILTERS = [
  { key: "pending", label: () => t("examReview.needsGrading") },
  { key: "all", label: () => t("examReview.allStudents") },
  { key: "reviewed", label: () => t("examReview.upToDate") },
] as const;

export function ExamReviewStudentsV2() {
  const [status, setStatus] = useState<string>("pending");
  const [search, setSearch] = useState("");
  const [page, setPage] = usePage(`${status}|${search}`);
  const navigate = useNavigate();
  const { data, isLoading, isFetching, isError } = useGetReviewStudentsQuery({
    page, status, search: search.trim() || undefined,
  });

  const columns: Column<ReviewStudent>[] = [
    {
      key: "student", header: t("examReview.student"), className: "min-w-[220px]",
      cell: (s) => (
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-ui-tint-primary text-[13px] font-bold text-ui-primary-ink">
            {s.name?.[0] ?? "?"}
          </span>
          <div className="flex min-w-0 flex-col">
            {/* the row's link: Enter or a click opens the student's submissions, as the current list */}
            <Link to={`/exams/review/${s.user_id}`} data-student-link onClick={(e) => e.stopPropagation()}
              className={cn("truncate font-semibold text-ui-ink no-underline hover:underline", FOCUS)}><bdi>{s.name}</bdi></Link>
            <span className="text-xs text-ui-ink-muted"><bdi>{[s.grade, s.phone].filter(Boolean).join(" · ") || "—"}</bdi></span>
          </div>
        </div>
      ),
    },
    {
      key: "status", header: t("examReview.status"),
      cell: (s) => s.pending_count > 0
        ? <Chip tone="warn" dot>{t("examReview.pendingCount", { count: s.pending_count })}</Chip>
        : <Chip tone="good" dot>{t("examReview.allGraded")}</Chip>,
    },
    { key: "attempts", header: t("examReview.attempts"), align: "end", cell: (s) => t("examReview.attemptsCount", { count: s.attempts_count }) },
    { key: "avg", header: t("examReview.average"), align: "end", cell: (s) => <PctChip pct={s.avg_pct} /> },
    { key: "last", header: t("examReview.lastSubmission"), align: "end", cell: (s) => <span className="text-xs text-ui-ink-muted">{formatDate(s.last_submitted_at)}</span> },
  ];

  const empty = isLoading ? t("examReview.loading") : (
    <div className="flex flex-col items-center gap-2">
      <GraduationCap size={30} aria-hidden="true" className="opacity-40" />
      {status === "pending" ? t("examReview.nothingToGrade") : t("examReview.noStudents")}
      {status === "pending" && <Btn size="sm" onClick={() => setStatus("all")}>{t("examReview.showAllStudents")}</Btn>}
    </div>
  );

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" data-screen="exam-review-v2" className="flex flex-1 flex-col">
        <StaffTopBar title={t("sidebar.examsQuizzes")} eyebrow={t("examReview.subtitle")} />
        <div className="flex flex-col gap-4 px-7 py-6">
          <ExamsTabsV2 />
          <div className="flex flex-wrap items-center gap-3">
            <div role="group" aria-label={t("examReview.filter")} className="inline-flex gap-1 rounded-xl bg-ui-sunken p-1 text-[13px]">
              {STATUS_FILTERS.map(({ key, label }) => (
                <button key={key} type="button" aria-pressed={status === key} onClick={() => setStatus(key)}
                  className={cn("cursor-pointer rounded-[9px] px-3.5 py-1.5", FOCUS,
                    status === key ? "bg-ui-card font-semibold text-ui-ink shadow-sm" : "text-ui-ink-muted hover:text-ui-ink")}>
                  {label()}
                </button>
              ))}
            </div>
            <SearchInput label={t("examReview.searchStudents")} value={search} onChange={(e) => setSearch(e.target.value)} className="w-full max-w-xs" />
            {data && <Muted className="ms-auto">{t("examReview.studentsCount", { count: data.count })}</Muted>}
          </div>
          {isError ? <Alert message={t("examReview.loadError")} /> : (
            <Table caption={t("examReview.subtitle")} columns={columns} rows={data?.results ?? []} rowKey={(s) => s.user_id}
              stickyHeader busy={isFetching && !isLoading} empty={empty}
              onRowClick={(s) => navigate(`/exams/review/${s.user_id}`)} />
          )}
          {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} />}
        </div>
      </div>
    </StaffSurface>
  );
}
