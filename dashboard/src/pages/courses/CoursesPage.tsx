import { useState } from "react";
import { Plus, BookOpen, EyeOff, Eye, Trash2, ChevronRight, Search, Pencil } from "lucide-react";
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
import { cn } from "@/lib/utils";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";

function ConfirmDialog({
  open, onClose, onConfirm, title, message,
}: {
  open: boolean; onClose: () => void; onConfirm: () => void; title: string; message: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent title={title}>
        <p className="text-sm text-[#7A90B5] mt-1 mb-6">{message}</p>
        <div className="flex gap-3 justify-end">
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="danger" size="sm" onClick={() => { onConfirm(); onClose(); }}>Delete</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CreateCourseModal({ open, onClose }: { open: boolean; onClose: () => void }) {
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
      <DialogContent title="New Course">
        <div className="flex flex-col gap-4 mt-2">
          <Input
            label="Course Title"
            placeholder="e.g. Grammar Essentials"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreate()}
            autoFocus
          />
          <Textarea
            label="Description"
            placeholder="Brief description of what students will learn..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
          />
          <div>
            <Input
              label="Price (EGP)"
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
            <p className={cn("text-xs mt-1.5", priceInvalid ? "text-red-400" : "text-[#445A7A]")}>
              {priceInvalid ? "Enter 0 or a positive amount." : priceNum > 0 ? `Students will pay ${priceNum.toFixed(2)} EGP.` : "0 = free course."}
            </p>
          </div>
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
            <Button size="sm" onClick={handleCreate} loading={isLoading} disabled={!title.trim() || priceInvalid}>
              <Plus className="w-3.5 h-3.5" /> Create & Open
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CourseCard({ course }: { course: Course }) {
  const navigate = useNavigate();
  const [updateCourse] = useUpdateCourseMutation();
  const [deleteCourse] = useDeleteCourseMutation();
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
                <p className="text-xs text-[#445A7A] mt-1 italic">No description</p>
              )}
              <div className="flex items-center gap-3 mt-3">
                <Badge variant={course.is_active ? "success" : "outline"}>
                  {course.is_active ? "Active" : "Hidden"}
                </Badge>
                <span className={cn("text-xs font-semibold", Number(course.price) > 0 ? "text-[#E8BB38]" : "text-[#7A90B5]")}>
                  {Number(course.price) > 0 ? `${Number(course.price).toFixed(2)} EGP` : "Free"}
                </span>
                <span className="text-xs text-[#445A7A]">
                  {(course.module_count ?? 0) > 0 ? `${course.module_count} modules` : "No modules"}
                </span>
              </div>
            </div>

            {/* Actions — subtle at rest, full on hover */}
            <div className="flex items-center gap-0.5 opacity-30 group-hover:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
              <Button
                variant="ghost"
                size="icon"
                title={course.is_active ? "Hide course" : "Show course"}
                onClick={() => updateCourse({ id: course.id, is_active: !course.is_active })}
              >
                {course.is_active ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                title="Edit course"
                onClick={() => navigate(`/courses/${course.id}`)}
              >
                <Pencil className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                title="Delete course"
                className="hover:text-red-400 hover:bg-red-500/10"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>

            <ChevronRight className="w-4 h-4 text-[#3A8DE8] shrink-0 self-center opacity-0 group-hover:opacity-60 transition-opacity" />
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => deleteCourse(course.id)}
        title={`Delete "${course.title}"?`}
        message="This will permanently delete the course and all its modules, lectures, and assessments. This action cannot be undone."
      />
    </>
  );
}

export function CoursesPage() {
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = usePage(search.trim());
  const { data, isLoading } = useGetCoursesPageQuery({ page, search: search.trim() || undefined });
  const filtered = data?.results ?? [];
  const activeCount = data?.active ?? 0;

  return (
    <div>
      <TopBar title="Courses" subtitle="Manage course content and structure" />
      <div className="p-7">

        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#445A7A]" />
            <input
              className="w-full rounded-lg bg-[#111F38] border border-[#2A4570] pl-9 pr-3 py-2.5 text-sm text-[#E8EEF8] placeholder:text-[#445A7A] focus:outline-none focus:ring-2 focus:ring-[#1D5CA8]/60 focus:border-[#2270CC] transition-all"
              placeholder="Search courses..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-2 text-xs text-[#445A7A] ml-1">
            <span>{data?.count ?? 0} courses</span>
            <span className="text-[#1C2E4A]">·</span>
            <span>{activeCount} active</span>
          </div>

          <Button className="ml-auto" onClick={() => setShowCreate(true)}>
            <Plus className="w-4 h-4" /> New Course
          </Button>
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
            {!search && (
              <Button size="sm" onClick={() => setShowCreate(true)}>
                <Plus className="w-3.5 h-3.5" /> Create First Course
              </Button>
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
            <Pager page={data.page ?? page} total={data.count} onChange={setPage} label="courses" />
          </div>
        )}
      </div>

      <CreateCourseModal open={showCreate} onClose={() => setShowCreate(false)} />
    </div>
  );
}
