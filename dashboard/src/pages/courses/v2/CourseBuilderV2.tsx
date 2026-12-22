/**
 * The redesigned course builder (docs/design/redesign.md §3.2, plan PR 17), shown for staff_ui_v2 = 'v2' only
 * (CourseBuilderPage picks it). A curriculum list with an inspector instead of the admin-style panels; light by
 * default, dark by the staff member's choice (StaffSurface).
 *
 * Presentation only: the same queries, mutations and arguments as the current builder, the same permission
 * checks (courses.change_course for the course, courses.change_contentplacement for the content,
 * payments.view_enrollment for the students), and "Open in studio" behind useCanOpenStudio with the same target.
 * The publish / hide button also needs courses.publish_course, which the server asks for any is_active change
 * (the current builder shows it with courses.change_course alone, and the server then refuses it).
 */
import { useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowRight, BookOpen, Eye, EyeOff, Moon, Plus, Sun } from "lucide-react";
import { t } from "@/i18n";
import { usePermissions } from "@/lib/permissions";
import { useGetCourseLocksQuery } from "@/services/locksApi";
import { collectModules } from "@/lib/tree";
import { useStaffTheme } from "@/lib/uiVersion";
import { cn } from "@/lib/utils";
import { StaffSurface } from "@/components/StaffSurface";
import { useGetCourseQuery, useUpdateCourseMutation } from "@/services/coursesApi";
import { apiErrorMessage, useGetCourseTreeQuery } from "@/services/libraryApi";
import { AddDialog, type Container } from "../CourseBuilderPage";
import { Curriculum } from "./Curriculum";
import { DetailsTab, PriceTab } from "./CourseSettings";
import { useCourseDraft } from "./useCourseDraft";
import { Inspector } from "./Inspector";
import { StudentsTab } from "./StudentsTab";
import { LocksTab } from "./LocksTab";
import { indexTree, totals } from "./tree";
import { btnClass, FOCUS } from "./styles";
import { Alert, Btn, Chip, Muted, Status } from "./ui";
import { WriteAction } from "@/components/WriteAction";

type Tab = "content" | "details" | "price" | "students" | "locks";

export function CourseBuilderV2() {
  const { can, canArea } = usePermissions();
  const canEditCourse = can("courses.change_course");
  // Publishing / hiding the course is its own permission on the server (library_serializers.py, validate).
  const canPublish = canEditCourse && can("courses.publish_course");
  const canEditContent = can("courses.change_contentplacement");
  const canSeeStudents = can("payments.view_enrollment");
  const courseId = Number(useParams().courseId);
  // exam locks belong to the exams module: when it is OFF the endpoint answers 404 and the tab is not shown
  // shown only once the endpoint ANSWERED (never while loading, never on 403/404/500), so flag/exams OFF is identical
  const { isSuccess: examsOn } = useGetCourseLocksQuery(courseId, { skip: !can("courses.view_course") });
  const { data: course } = useGetCourseQuery(courseId);
  const { data: tree, isLoading, isError } = useGetCourseTreeQuery(courseId);
  const [updateCourse] = useUpdateCourseMutation();
  const { theme, toggleTheme } = useStaffTheme();
  const [tab, setTab] = useState<Tab>("content");
  // `?item=<placement id>` opens the builder at that item (the library's "used in" links)
  const [params] = useSearchParams();
  const linked = Number(params.get("item")) || null;
  const [selected, setSelected] = useState<number | null>(linked);
  const [seenLink, setSeenLink] = useState(linked);
  if (linked !== seenLink) {   // a new link while open (the inspector's own "used in" list): select it too
    setSeenLink(linked);
    if (linked) setSelected(linked);
  }
  const [addTo, setAddTo] = useState<Container | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const d = useCourseDraft(course);

  const items = useMemo(() => tree?.items ?? [], [tree]);
  const modules = useMemo(() => collectModules(items), [items]);
  const index = useMemo(() => indexTree(items, { course: courseId, label: t("courseBuilder.courseRoot") }), [items, courseId]);
  const sum = useMemo(() => totals(items), [items]);

  async function run(p: Promise<unknown> & { unwrap?: () => Promise<unknown> }) {
    setError(null);
    try {
      await (p.unwrap ? p.unwrap() : p);
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  }

  async function saveDetails() {
    setError(null); setSaved(false);
    try {
      await d.save();
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // A message belongs to the action that raised it: switching tabs clears it, so a failed header action is never
  // read as an error of the tab opened next (the owner's demo: "is_active: …" on the students tab).
  function openTab(id: Tab) {
    setTab(id);
    setError(null);
    setSaved(false);
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "content", label: t("courseBuilderV2.tab.content") },
    { id: "details", label: t("courseBuilderV2.tab.details") },
    { id: "price", label: t("courseBuilderV2.tab.price") },
    ...(course && canSeeStudents ? [{ id: "students" as Tab, label: t("courseBuilderV2.tab.students") }] : []),
    ...(course && examsOn && can("courses.view_course") ? [{ id: "locks" as Tab, label: t("courseBuilderV2.tab.locks") }] : []),
  ];
  const totalsLine = [
    t("courseBuilderV2.units", { count: sum.module }),
    t("courseBuilderV2.lectures", { count: sum.lecture }),
    sum.document ? t("courseBuilderV2.files", { count: sum.document }) : null,
    sum.assessment ? t("courseBuilderV2.assessments", { count: sum.assessment }) : null,
    sum.minutes ? t("courseBuilderV2.minutes", { count: sum.minutes }) : null,
  ].filter(Boolean).join(" · ");

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" className="flex flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-ui-line bg-ui-card px-7 py-4">
          <div className="flex min-w-0 items-center gap-4">
            <Link to="/courses" aria-label={t("courseBuilderV2.back")} title={t("courseBuilderV2.back")}
              className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-ui-line-strong text-ui-ink-soft hover:bg-ui-sunken", FOCUS)}>
              <ArrowRight size={18} className="ltr:rotate-180" aria-hidden="true" />
            </Link>
            <span className="hidden h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-ui-tint-primary text-ui-primary-ink sm:flex">
              <BookOpen size={26} aria-hidden="true" />
            </span>
            <div className="flex min-w-0 flex-col gap-1.5">
              <h1 className="m-0 truncate font-ui-display text-[22px] font-bold text-ui-ink">{course?.title ?? t("courseBuilderV2.title")}</h1>
              {course && (
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone={course.is_active ? "good" : "warn"} dot>{course.is_active ? t("courseBuilderV2.published") : t("courseBuilderV2.hiddenCourse")}</Chip>
                  {tree && <Chip>{totalsLine}</Chip>}
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Btn size="icon" className="h-10 w-10" onClick={toggleTheme} aria-label={theme === "dark" ? t("courseBuilderV2.lightMode") : t("courseBuilderV2.darkMode")}>
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </Btn>
            {canArea("library") && <Link to="/library" className={btnClass("quiet")}>{t("courseBuilder.contentLibrary")}</Link>}
            {canArea("questionBank") && <Link to="/question-bank" className={btnClass("quiet")}>{t("courseBuilder.questionBank")}</Link>}
            {course && canEditCourse && (
              <WriteAction><Btn disabled={!d.dirty || d.saving} onClick={saveDetails}>{d.saving ? t("courseBuilderV2.saving") : t("courseBuilderV2.save")}</Btn></WriteAction>
            )}
            {course && canPublish && (
              <WriteAction><Btn tone={course.is_active ? "quiet" : "primary"} onClick={() => run(updateCourse({ id: courseId, is_active: !course.is_active } as never))}>
                {course.is_active
                  ? <><EyeOff size={16} aria-hidden="true" /> {t("courseBuilder.hideFromStudents")}</>
                  : <><Eye size={16} aria-hidden="true" /> {t("courseBuilder.publish")}</>}
              </Btn></WriteAction>
            )}
          </div>
        </header>

        <div role="tablist" aria-label={t("courseBuilderV2.sections")} className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-ui-line bg-ui-card px-7">
          {tabs.map((x) => (
            <button key={x.id} type="button" role="tab" id={`cb-tab-${x.id}`} aria-controls={`cb-panel-${x.id}`} aria-selected={tab === x.id}
              onClick={() => openTab(x.id)}
              className={cn("-mb-px cursor-pointer whitespace-nowrap border-b-[2.5px] px-3.5 py-3.5 text-[14.5px]", FOCUS,
                tab === x.id ? "border-ui-primary-ink font-semibold text-ui-primary-ink" : "border-transparent text-ui-ink-muted hover:text-ui-ink")}>
              {x.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-4 px-7 py-6">
          <Alert message={error} />
          <Status>{saved ? t("courseBuilder.courseDetailsSaved") : null}</Status>
          {!canEditCourse && !canEditContent && <p role="note" className="m-0 text-[13px] text-ui-ink-muted">{t("courseBuilder.readOnlyYourRoleCan")}</p>}

          <div role="tabpanel" id={`cb-panel-${tab}`} aria-labelledby={`cb-tab-${tab}`}>
            {tab === "content" && (
              <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_360px]">
                <div className="flex min-w-0 flex-col gap-4">
                  {canEditContent && (
                    <div className="flex justify-end">
                      <WriteAction><Btn tone="primary" data-add-to-course onClick={() => setAddTo({ course: courseId, label: t("courseBuilder.courseRoot") })}>
                        <Plus size={16} aria-hidden="true" /> {t("courseBuilder.addToCourse")}
                      </Btn></WriteAction>
                    </div>
                  )}
                  {isLoading && <Muted>{t("courseBuilder.loading")}</Muted>}
                  {isError && <Alert message={t("courseBuilder.couldNotLoadTheCourse")} />}
                  {tree && items.length === 0 && (
                    <div className="rounded-2xl border border-dashed border-ui-line-strong px-6 py-10 text-center">
                      <Muted>{t("courseBuilder.thisCourseIsEmptyAdd")}</Muted>
                    </div>
                  )}
                  {tree && items.length > 0 && (
                    <Curriculum nodes={items} courseId={courseId} selected={selected} onSelect={setSelected}
                      canEditContent={canEditContent} onAdd={setAddTo} run={run} />
                  )}
                  {tree && canEditContent && (
                    <WriteAction><button type="button" onClick={() => setAddTo({ course: courseId, label: t("courseBuilder.courseRoot") })}
                      className={cn("h-14 cursor-pointer rounded-2xl border-[1.5px] border-dashed border-ui-line-strong bg-transparent text-[14.5px] font-semibold text-ui-primary-ink hover:bg-ui-tint-primary", FOCUS)}>
                      + {t("courseBuilderV2.addUnitOrItem")}
                    </button></WriteAction>
                  )}
                </div>
                <Inspector entry={selected != null ? index.get(selected) : undefined} courseId={courseId} modules={modules}
                  canEditContent={canEditContent} onAdd={setAddTo} run={run} />
              </div>
            )}
            {/* Native disabled fieldsets: read-only without courses.change_course, as the current builder. */}
            {tab === "details" && course && (
              <fieldset disabled={!canEditCourse} className="m-0 min-w-0 border-0 p-0"><DetailsTab course={course} d={d} /></fieldset>
            )}
            {tab === "price" && course && (
              <fieldset disabled={!canEditCourse} className="m-0 min-w-0 border-0 p-0"><PriceTab d={d} /></fieldset>
            )}
            {tab === "students" && course && canSeeStudents && <StudentsTab course={course} />}
            {tab === "locks" && course && examsOn && (
              canEditCourse ? <LocksTab courseId={course.id} /> : <fieldset disabled className="m-0 min-w-0 border-0 p-0"><LocksTab courseId={course.id} /></fieldset>
            )}
          </div>
        </div>
      </div>
      {addTo && <AddDialog container={addTo} onClose={() => setAddTo(null)} />}
    </StaffSurface>
  );
}
