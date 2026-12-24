/**
 * The redesigned course list (design fix plan PR 4; finding #9), shown for staff_ui_v2 = 'v2' only (CoursesPage picks
 * it). No board exists for this screen: it follows the staff home and course builder language (owner's decision,
 * 2026-12-07): the kit top bar, headline tiles, and cards on the redesign tokens, light by default, dark by choice.
 *
 * Presentation only, with the current page's rules and calls:
 * - the same list call (page, search) and its `active` count; the same pager;
 * - "New course" under `courses.add_course`, hide / show under `courses.change_course`, delete under
 *   `courses.delete_course`; editing opens the course builder, as today;
 * - the same create call (title, description, price, active, order = number of courses) and the same delete flow:
 *   blocked when the course has enrolled students (or the server answers 409), with "hide instead".
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BookOpen, Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { StaffSurface } from "@/components/StaffSurface";
import { btnClass } from "@/components/kit/styles";
import { Alert, Btn, Chip, Field, Input, SearchInput, StaffTopBar, TablePager, Textarea } from "@/components/kit/ui";
import { Dialog, EmptyState, Notice } from "@/components/kit/list";
import { t } from "@/i18n";
import { currencyLabel, formatMoney } from "@/lib/money";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { apiErrorMessage } from "@/services/libraryApi";
import {
  useCreateCourseMutation, useDeleteCourseMutation, useGetCoursesPageQuery, useGetCoursesQuery, useUpdateCourseMutation,
} from "@/services/coursesApi";
import type { Course } from "@/types";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";

const price = (c: Pick<Course, "price">) => Number(c.price)

/** The server's 409 for a course with enrollments carries the count; anything else is a plain error. */
function deleteError(err: unknown): { blocked: number } | { message: string } {
  const data = (err as { data?: { code?: string; enrollment_count?: number } })?.data
  if (data?.code === "course_has_enrollments") return { blocked: data.enrollment_count ?? 0 }
  return { message: apiErrorMessage(err) }
}

function DeleteCourseDialog({ course, onClose }: { course: Course; onClose: () => void }) {
  const [deleteCourse, { isLoading: deleting }] = useDeleteCourseMutation()
  const [updateCourse, { isLoading: hiding }] = useUpdateCourseMutation()
  const [blockedBy, setBlockedBy] = useState<number | null>((course.enrollment_count ?? 0) > 0 ? course.enrollment_count ?? 0 : null)
  const [error, setError] = useState<string | null>(null)

  async function onDelete() {
    setError(null)
    try { await deleteCourse(course.id).unwrap(); onClose() } catch (e) {
      const r = deleteError(e)
      if ("blocked" in r) setBlockedBy(r.blocked); else setError(r.message)
    }
  }
  async function onHide() {
    try { await updateCourse({ id: course.id, is_active: false }).unwrap(); onClose() } catch (e) { setError(apiErrorMessage(e)) }
  }

  const blocked = blockedBy !== null
  return (
    <Dialog title={blocked ? t("coursesV2.blockedTitle", { title: course.title }) : t("coursesV2.deleteTitle", { title: course.title })}
      onClose={onClose} width={480}
      footer={<>
        <Btn onClick={onClose}>{blocked ? t("coursesV2.close") : t("courses.cancel")}</Btn>
        {blocked
          ? course.is_active && <WriteAction><Btn tone="primary" disabled={hiding} onClick={onHide}><EyeOff size={15} /> {t("courses.hideCourseInstead")}</Btn></WriteAction>
          : <WriteAction><Btn tone="danger" disabled={deleting} onClick={onDelete}><Trash2 size={15} /> {t("courses.delete")}</Btn></WriteAction>}
      </>}>
      {blocked
        ? <Notice tone="warn">{t("coursesV2.blockedBody", { count: blockedBy })}</Notice>
        : <p className="m-0 text-sm text-ui-ink-soft">{t("courses.thisWillPermanentlyDeleteThe")}</p>}
      <Alert message={error} />
    </Dialog>
  )
}

function CreateCourseDialog({ onClose }: { onClose: () => void }) {
  const readOnly = useReadOnly();
  const { can } = usePermissions()
  const navigate = useNavigate()
  const [createCourse, { isLoading }] = useCreateCourseMutation()
  const { data: courses = [] } = useGetCoursesQuery()
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [amount, setAmount] = useState("0")
  const n = Number(amount)
  const invalid = amount.trim() === "" || Number.isNaN(n) || n < 0
  const [error, setError] = useState<string | null>(null)

  async function create() {
    if (!title.trim() || invalid) return
    setError(null)
    const result = await createCourse({ title, description, price: n.toFixed(2),
      // The server refuses a published new course from staff without the publish permission.
      is_active: can("courses.publish_course"), order: courses.length })
    if ("data" in result && result.data) { onClose(); navigate(`/courses/${result.data.id}`) }
    else if ("error" in result) setError(apiErrorMessage(result.error))
  }

  return (
    <Dialog title={t("coursesV2.createTitle")} onClose={onClose}
      footer={<>
        <Btn onClick={onClose}>{t("courses.cancel")}</Btn>
        <WriteAction><Btn tone="primary" disabled={isLoading || !title.trim() || invalid} onClick={create}><Plus size={15} /> {t("courses.createOpen")}</Btn></WriteAction>
      </>}>
      <Field label={t("courses.courseTitle")}>
        <Input value={title} placeholder={t("courses.eGGrammarEssentials")} onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !readOnly && create()} />
      </Field>
      <Field label={t("courses.description")}>
        <Textarea rows={3} value={description} placeholder={t("courses.briefDescriptionOfWhatStudents")} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label={t("common.priceLabel", { currency: currencyLabel() })} error={invalid ? t("coursesV2.priceInvalid") : null}
        hint={n > 0 ? t("coursesV2.priceHintPaid", { amount: formatMoney(n) }) : t("coursesV2.priceHintFree")}>
        <Input type="number" min={0} step="0.01" inputMode="decimal" dir="ltr" value={amount} aria-invalid={invalid}
          onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Alert message={error} />
    </Dialog>
  )
}

function CourseCardV2({ course }: { course: Course }) {
  const { can } = usePermissions()
  const [updateCourse, { isLoading: toggling }] = useUpdateCourseMutation()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const enrolled = course.enrollment_count ?? 0
  const modules = course.module_count ?? 0
  const p = price(course)

  return (
    <li className="group flex flex-col overflow-hidden rounded-2xl border border-ui-line bg-ui-card transition-shadow hover:shadow-ui"
      data-course-id={course.id}>
      <Link to={`/courses/${course.id}`} className="block focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ui-primary-ink"
        aria-label={`${course.title} — ${t("coursesV2.open")}`}>
        {course.thumbnail
          ? <img src={course.thumbnail} alt="" loading="lazy" className="aspect-[2/1] w-full border-b border-ui-line object-cover" />
          : (
            <span aria-hidden="true" className="flex aspect-[2/1] w-full items-center justify-center border-b border-ui-line bg-ui-tint-primary text-ui-primary-ink">
              <BookOpen size={40} strokeWidth={1.5} />
            </span>
          )}
      </Link>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <h3 dir="auto" className={cn("m-0 line-clamp-2 font-ui-display text-[15px] font-semibold", course.is_active ? "text-ui-ink" : "text-ui-ink-soft")}>
            {course.title}
          </h3>
          <Chip tone={course.is_active ? "good" : "neutral"} dot>{course.is_active ? t("coursesV2.statusPublished") : t("coursesV2.statusHidden")}</Chip>
        </div>
        <p dir="auto" className={cn("m-0 line-clamp-2 min-h-[2.6em] text-[13px] leading-relaxed", course.description ? "text-ui-ink-soft" : "text-ui-ink-muted")}>
          {course.description || t("coursesV2.noDescription")}
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Chip tone={p > 0 ? "accent" : "primary"}>{p > 0 ? formatMoney(p) : t("coursesV2.free")}</Chip>
          <span className="text-ui-ink-muted">{modules > 0 ? t("coursesV2.modules", { count: modules }) : t("coursesV2.modules_zero")}</span>
          {enrolled > 0 && <><span aria-hidden="true" className="text-ui-line-strong">·</span><span className="text-ui-ink-muted">{t("coursesV2.enrolled", { count: enrolled })}</span></>}
        </div>
        <div className="mt-auto flex items-center gap-1.5 border-t border-ui-line pt-3">
          <WriteAction><Link to={`/courses/${course.id}`} className={cn(btnClass("tint", "sm"), "me-auto")}><Pencil size={14} /> {t("courses.editCourse")}</Link></WriteAction>
          {can("courses.change_course") && (
            <WriteAction><Btn size="icon" disabled={toggling} aria-label={course.is_active ? t("coursesV2.hide") : t("coursesV2.show")}
              title={course.is_active ? t("coursesV2.hide") : t("coursesV2.show")}
              onClick={() => updateCourse({ id: course.id, is_active: !course.is_active })}>
              {course.is_active ? <EyeOff size={15} /> : <Eye size={15} />}
            </Btn></WriteAction>
          )}
          {can("courses.delete_course") && (
            <WriteAction><Btn size="icon" tone="danger" aria-label={t("coursesV2.delete")}
              title={enrolled > 0 ? t("coursesV2.cantDelete", { count: enrolled }) : t("coursesV2.delete")}
              onClick={() => setConfirmDelete(true)}>
              <Trash2 size={15} />
            </Btn></WriteAction>
          )}
        </div>
      </div>
      {confirmDelete && <DeleteCourseDialog course={course} onClose={() => setConfirmDelete(false)} />}
    </li>
  )
}

function Tile({ label, value, tone }: { label: string; value: number | undefined; tone: "primary" | "good" | "neutral" }) {
  const dot = { primary: "bg-ui-primary", good: "bg-ui-good", neutral: "bg-ui-ink-muted" }[tone]
  return (
    <div data-tile className="flex items-center justify-between gap-3 rounded-2xl border border-ui-line bg-ui-card px-5 py-4">
      <span className="flex items-center gap-2 text-[13px] text-ui-ink-muted"><span aria-hidden="true" className={cn("size-2 rounded-full", dot)} />{label}</span>
      <span className="font-ui-display text-[26px] font-bold tabular-nums text-ui-ink">{value ?? "—"}</span>
    </div>
  )
}

export function CoursesListV2() {
  const canAdd = usePermissions().can("courses.add_course")
  const [search, setSearch] = useState("")
  const [page, setPage] = usePage(search.trim())
  const [creating, setCreating] = useState(false)
  const { data, isLoading, isError } = useGetCoursesPageQuery({ page, search: search.trim() || undefined })
  const courses = data?.results ?? []
  const total = data?.count
  const active = data ? data.active ?? 0 : undefined

  return (
    <StaffSurface className="flex flex-col">
      <div data-screen="courses-v2" className="contents">
        <StaffTopBar title={t("coursesV2.title")} eyebrow={t("coursesV2.eyebrow")}
          actions={canAdd && <WriteAction><Btn tone="primary" onClick={() => setCreating(true)}><Plus size={15} /> {t("coursesV2.newCourse")}</Btn></WriteAction>} />

        <div className="flex flex-col gap-5 p-6">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Tile label={t("coursesV2.total")} value={total} tone="primary" />
            <Tile label={t("coursesV2.published")} value={active} tone="good" />
            <Tile label={t("coursesV2.hidden")} value={total !== undefined && active !== undefined ? Math.max(0, total - active) : undefined} tone="neutral" />
          </div>

          <SearchInput label={t("coursesV2.search")} className="w-full sm:w-80" value={search} onChange={(e) => setSearch(e.target.value)} />

          {isError && <Alert message={t("coursesV2.loadError")} />}
          {isLoading ? (
            <div aria-busy="true" className="rounded-2xl border border-ui-line bg-ui-card px-4 py-10 text-center text-[13px] text-ui-ink-muted">{t("coursesV2.loading")}</div>
          ) : courses.length === 0 ? (!isError && (
            <div className="rounded-2xl border border-ui-line bg-ui-card">
              <EmptyState icon={<BookOpen size={20} />}
                title={search.trim() ? t("coursesV2.noMatchTitle") : t("coursesV2.emptyTitle")}
                hint={search.trim() ? t("coursesV2.noMatchHint") : t("coursesV2.emptyHint")}
                action={!search.trim() && canAdd && <WriteAction><Btn tone="primary" className="mt-2" onClick={() => setCreating(true)}><Plus size={15} /> {t("courses.createFirstCourse")}</Btn></WriteAction>} />
            </div>
          )) : (
            <ul aria-label={t("coursesV2.coursesLabel")} className="m-0 grid list-none grid-cols-1 gap-4 p-0 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {courses.map((c) => <CourseCardV2 key={c.id} course={c} />)}
            </ul>
          )}

          {data && courses.length > 0 && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} />}
        </div>
      </div>
      {creating && <CreateCourseDialog onClose={() => setCreating(false)} />}
    </StaffSurface>
  )
}
