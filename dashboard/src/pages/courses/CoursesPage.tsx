import { useState } from "react";
import { Plus, BookOpen, EyeOff, Eye, Trash2, ChevronRight, Search, Pencil, AlertTriangle } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { TopBar } from "@/components/layout/TopBar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  useGetCoursesQuery,
  useGetCoursesPageQuery,
  useCreateCourseMutation,
  useUpdateCourseMutation,
  useDeleteCourseMutation,
} from "@/services/coursesApi";
import type { Course } from "@/types";
import { currencyLabel, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { apiErrorMessage } from "@/services/libraryApi";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { t } from "@/i18n";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { CoursesListV2 } from "./v2/CoursesListV2";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";

/** Explains why a course with enrolled students can't be deleted (server returns 409 with the count). */
function blockedMessage(count: number) {
  return `${count} ${count === 1 ? "student is" : "students are"} enrolled in this course. Deleting it would remove ` +
    "content they have access to (and paid for), so it is blocked. Hide the course instead to stop new sign-ups, " +
    "or revoke the enrollments from the course's Enrolled students panel first.";
}

function deleteErrorMessage(err: unknown): string {
  const data = (err as { status?: number; data?: { code?: string; enrollment_count?: number } })?.data;
  if (data?.code === "course_has_enrollments") return blockedMessage(data.enrollment_count ?? 0);
  return apiErrorMessage(err);
}

function DeleteCourseDialog({ course, open, onClose }: { course: Course; open: boolean; onClose: () => void }) {
  const [deleteCourse, { isLoading: deleting }] = useDeleteCourseMutation();
  const [updateCourse, { isLoading: hiding }] = useUpdateCourseMutation();
  const [error, setError] = useState<string | null>(null);
  const enrolled = course.enrollment_count ?? 0;
  const blocked = enrolled > 0 || error !== null;

  function close() { setError(null); onClose(); }

  async function onDelete() {
    setError(null);
    try {
      await deleteCourse(course.id).unwrap();
      close();
    } catch (e) {
      setError(deleteErrorMessage(e));
    }
  }

  async function onHide() {
    try { await updateCourse({ id: course.id, is_active: false }).unwrap(); close(); }
    catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent title={blocked ? `“${course.title}” can't be deleted` : `Delete "${course.title}"?`}>
        {blocked ? (
          <div role="alert" className="mt-1 mb-6 flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="text-sm text-[#E8EEF8] leading-relaxed">{error ?? blockedMessage(enrolled)}</p>
          </div>
        ) : (
          <p className="text-sm text-[#7A90B5] mt-1 mb-6">
            {t("courses.thisWillPermanentlyDeleteThe")}
          </p>
        )}
        <div className="flex gap-3 justify-end">
          <Button variant="ghost" size="sm" onClick={close}>{blocked ? "Close" : "Cancel"}</Button>
          {blocked ? (
            course.is_active && (
              <WriteAction><Button variant="secondary" size="sm" onClick={onHide} loading={hiding}>
                <EyeOff className="w-3.5 h-3.5" /> {t("courses.hideCourseInstead")}
              </Button></WriteAction>
            )
          ) : (
            <WriteAction><Button variant="danger" size="sm" onClick={onDelete} loading={deleting}>{t("courses.delete")}</Button></WriteAction>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CreateCourseModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const readOnly = useReadOnly();
  const navigate = useNavigate();
  const [createCourse, { isLoading }] = useCreateCourseMutation();
  const { data: courses = [] } = useGetCoursesQuery();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("0");
  const priceNum = Number(price);
  const priceInvalid = price.trim() === "" || Number.isNaN(priceNum) || priceNum < 0;

  async function handleCreate() {
    if (!title.trim() || priceInvalid) return;
    const result = await createCourse({ title, description, price: priceNum.toFixed(2), is_active: true, order: courses.length });
    if ("data" in result && result.data) {
      onClose();
      setTitle("");
      setDescription("");
      setPrice("0");
      navigate(`/courses/${result.data.id}`);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent title={t("courses.newCourse")}>
        <div className="flex flex-col gap-4 mt-2">
          <Input
            label={t("courses.courseTitle")}
            placeholder={t("courses.eGGrammarEssentials")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !readOnly && handleCreate()}
            autoFocus
          />
          <Textarea
            label={t("courses.description")}
            placeholder={t("courses.briefDescriptionOfWhatStudents")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
          />
          <div>
            <Input
              label={t("common.priceLabel", { currency: currencyLabel() })}
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
            <p className={cn("text-xs mt-1.5", priceInvalid ? "text-red-400" : "text-[#445A7A]")}>
              {priceInvalid ? "Enter 0 or a positive amount." : priceNum > 0 ? t("coursesV2.priceHintPaid", { amount: formatMoney(priceNum) }) : "0 = free course."}
            </p>
          </div>
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="ghost" size="sm" onClick={onClose}>{t("courses.cancel")}</Button>
            <WriteAction><Button size="sm" onClick={handleCreate} loading={isLoading} disabled={!title.trim() || priceInvalid}>
              <Plus className="w-3.5 h-3.5" /> {t("courses.createOpen")}
            </Button></WriteAction>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CourseCard({ course }: { course: Course }) {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [updateCourse] = useUpdateCourseMutation();
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <>
      <Card
        className={cn(
          "group relative cursor-pointer transition-all duration-200 overflow-hidden",
          "hover:border-[#2E4D78] hover:shadow-[0_4px_24px_rgba(0,0,0,0.55)]"
        )}
        onClick={() => navigate(`/courses/${course.id}`)}
      >
        {/* Cover image (or accent strip when the course has none) */}
        {course.thumbnail ? (
          <div className="aspect-[16/9] w-full overflow-hidden bg-[#111F38] border-b border-[#1C2E4A]">
            <img src={course.thumbnail} alt="" className="h-full w-full object-cover" loading="lazy" />
          </div>
        ) : (
          <div className="h-[3px] bg-gradient-to-r from-[#1A5FA0] via-[#2273C4] to-[#1A5FA0]" />
        )}

        <CardContent className="p-5">
          <div className="flex items-start gap-4">
            {/* Icon */}
            <div className="w-11 h-11 rounded-xl bg-[#1A5FA0]/20 border border-[#1A5FA0]/35 flex items-center justify-center shrink-0 mt-0.5 group-hover:bg-[#1A5FA0]/30 transition-colors">
              <BookOpen className="w-5 h-5 text-[#3A8DE8]" />
            </div>

            {/* Info */}
            <div className="flex-1 min-w-0">
              <h3 className="text-sm font-semibold text-[#E8EEF8] truncate group-hover:text-white transition-colors">{course.title}</h3>
              {course.description ? (
                <p className="text-xs text-[#7A90B5] mt-1 line-clamp-2 leading-relaxed">{course.description}</p>
              ) : (
                <p className="text-xs text-[#445A7A] mt-1 italic">{t("courses.noDescription")}</p>
              )}
              <div className="flex items-center gap-3 mt-3">
                <Badge variant={course.is_active ? "success" : "outline"}>
                  {course.is_active ? "Active" : "Hidden"}
                </Badge>
                <span className={cn("text-xs font-semibold", Number(course.price) > 0 ? "text-[#E8BB38]" : "text-[#7A90B5]")}>
                  {Number(course.price) > 0 ? formatMoney(course.price) : "Free"}
                </span>
                <span className="text-xs text-[#445A7A]">
                  {(course.module_count ?? 0) > 0 ? `${course.module_count} modules` : "No modules"}
                </span>
                {(course.enrollment_count ?? 0) > 0 && (
                  <span className="text-xs text-[#7A90B5]">{course.enrollment_count} {t("courses.enrolled")}</span>
                )}
              </div>
            </div>

            {/* Actions — subtle at rest, full on hover */}
            <div className="flex items-center gap-0.5 opacity-30 group-hover:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
              {can("courses.change_course") && <WriteAction><Button
                variant="ghost"
                size="icon"
                title={course.is_active ? "Hide course" : "Show course"}
                onClick={() => updateCourse({ id: course.id, is_active: !course.is_active })}
              >
                {course.is_active ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </Button></WriteAction>}
              <WriteAction><Button
                variant="ghost"
                size="icon"
                title={t("courses.editCourse")}
                onClick={() => navigate(`/courses/${course.id}`)}
              >
                <Pencil className="w-3.5 h-3.5" />
              </Button></WriteAction>
              {can("courses.delete_course") && <WriteAction><Button
                variant="ghost"
                size="icon"
                title={(course.enrollment_count ?? 0) > 0 ? `Can't delete — ${course.enrollment_count} enrolled students` : "Delete course"}
                className="hover:text-red-400 hover:bg-red-500/10"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button></WriteAction>}
            </div>

            <ChevronRight className="w-4 h-4 text-[#3A8DE8] shrink-0 self-center opacity-0 group-hover:opacity-60 transition-opacity" />
          </div>
        </CardContent>
      </Card>

      <DeleteCourseDialog course={course} open={confirmDelete} onClose={() => setConfirmDelete(false)} />
    </>
  );
}

/** staff_ui_v2 = 'v2': the redesigned list (v2/CoursesListV2); otherwise the current page, unchanged. */
export function CoursesPage() {
  const version = useStaffUiVersion();
  if (version === "v2") return <CoursesListV2 />;
  return <CoursesPageBody />;
}

function CoursesPageBody() {
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState("");
  const canAdd = usePermissions().can("courses.add_course");
  const [page, setPage] = usePage(search.trim());
  const { data, isLoading } = useGetCoursesPageQuery({ page, search: search.trim() || undefined });
  const filtered = data?.results ?? [];
  const activeCount = data?.active ?? 0;

  return (
    <div>
      <TopBar title={t("courses.courses")} subtitle={t("courses.manageCourseContentAndStructure")} />
      <div className="p-7">

        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#445A7A]" />
            <input
              className="w-full rounded-lg bg-[#111F38] border border-[#2A4570] ps-9 pe-3 py-2.5 text-sm text-[#E8EEF8] placeholder:text-[#445A7A] focus:outline-none focus:ring-2 focus:ring-[#1D5CA8]/60 focus:border-[#2270CC] transition-all"
              placeholder={t("courses.searchCourses")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-2 text-xs text-[#445A7A] ms-1">
            <span>{data?.count ?? 0} {t("courses.courses2")}</span>
            <span className="text-[#1C2E4A]">·</span>
            <span>{activeCount} {t("courses.active")}</span>
          </div>

          {canAdd && (
            <WriteAction><Button className="ms-auto" onClick={() => setShowCreate(true)}>
              <Plus className="w-4 h-4" /> {t("courses.newCourse")}
            </Button></WriteAction>
          )}
        </div>

        {/* Grid */}
        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {[...Array(6)].map((_, i) => (
              <Card key={i} className="animate-pulse">
                <div className="h-1.5 rounded-t-xl bg-[#1C2E4A]" />
                <CardContent className="p-5">
                  <div className="flex gap-4">
                    <div className="w-10 h-10 rounded-xl bg-[#1C2E4A] shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 bg-[#1C2E4A] rounded w-3/4" />
                      <div className="h-3 bg-[#1C2E4A] rounded w-1/2" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 gap-4">
            <div className="w-16 h-16 rounded-2xl bg-[#0C1628] border border-[#1C2E4A] flex items-center justify-center">
              <BookOpen className="w-7 h-7 text-[#2E5080]" />
            </div>
            <div className="text-center">
              <p className="text-sm font-medium text-[#E8EEF8]">
                {search ? "No courses match your search" : "No courses yet"}
              </p>
              <p className="text-xs text-[#445A7A] mt-1">
                {search ? "Try different keywords" : "Create your first course to get started"}
              </p>
            </div>
            {!search && canAdd && (
              <WriteAction><Button size="sm" onClick={() => setShowCreate(true)}>
                <Plus className="w-3.5 h-3.5" /> {t("courses.createFirstCourse")}
              </Button></WriteAction>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered.map((course) => (
              <CourseCard key={course.id} course={course} />
            ))}
          </div>
        )}
        {data && !isLoading && filtered.length > 0 && (
          <div className="mt-4 rounded-xl border border-[#1C2E4A] bg-[#0C1628] overflow-hidden">
            <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("courses.courses2")} />
          </div>
        )}
      </div>

      <CreateCourseModal open={showCreate} onClose={() => setShowCreate(false)} />
    </div>
  );
}
