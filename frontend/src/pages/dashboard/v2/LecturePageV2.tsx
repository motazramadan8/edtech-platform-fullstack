/**
 * The redesigned lecture page (ui_v2, docs/design/redesign.md §3.1, Course mockup). Same calls, same checks and
 * the same protected player as the current page (§4): the video plays only through ProtectedPlayer (directly or
 * inside InteractiveLecturePlayer), with the student watermark inside the player wrapper, raised above the
 * player's controls (§4.1). Chapters and in-video questions stay behind their own features.
 *
 * Course board layout (design fix plan PR 10): the focus layout (FocusShellV2: no app nav) with a bar of back,
 * breadcrumb and course progress; the unit chip; "محتوى الكورس" as an accordion of the course tree with opened
 * marks, the current lesson and the exams with their question counts; the next item; tabs about / files. The tree
 * comes from /api/courses/<id>/tree/ (the course page's call, cached when coming from it); without it the page
 * falls back to the unit list. Learning outcomes and due dates need data that does not exist yet (plan PR 7).
 *
 * Mark lesson done (§24): under the player, "خلّصت الدرس" (MarkDoneV2) for a student (the lecture answer carries
 * their progress). With a tree that lists completed lectures, the outline marks and the course progress count the
 * lessons done (watched or marked); an older tree keeps the opened marks.
 */
import { useParams, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { BookOpen, Check, Lock, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, Clock, FileText, Layers, Play } from 'lucide-react'
import { useGetLectureQuery, useGetCourseQuery, useGetCourseTreeQuery } from '@/services/coursesApi'
import { useMeQuery } from '@/services/authApi'
import { FocusShellV2 } from '@/components/dashboard/v2/FocusShellV2'
import { cn } from '@/lib/utils'
import type { CourseTree, TreeNode } from '@/types/api'
import { lectureCounts, leafPath, leaves, nextAfter, unitOf, type Leaf } from './lectureOutline'
import { ProtectedPlayer } from '@/components/video/ProtectedPlayer'
import { WatchProgressProvider } from '@/components/video/WatchProgressProvider'
import { PlaybackRenewal } from '@/components/video/PlaybackRenewal'
import { useEarlyTicket } from '@/components/video/earlyTicket'
import { watermarkText } from '@/lib/watermark'
import { formatClock } from '@/lib/format'
import { useFeature } from '@/lib/features'
import { InteractiveLecturePlayer } from '@/components/interactive/InteractiveLecturePlayer'
import { MarkDoneV2 } from './MarkDoneV2'
import { AccessProblem } from '@/components/LockedNotice'
import { accessExpiredOf, lockedByOf } from '@/lib/lockedBy'
import { Card, Chip, EmptyState, ListRow, PageHeader, ProgressBar, Skeleton, buttonClass, type Crumb } from '@/components/kit'

export default function LecturePageV2() {
  const { t } = useTranslation()
  const { courseId, lectureId } = useParams<{ courseId: string; lectureId: string }>()
  const cId = Number(courseId)
  const lId = Number(lectureId)

  const { data: course } = useGetCourseQuery(cId)
  const { data: lecture, isLoading, isError, error } = useGetLectureQuery({ courseId: cId, lectureId: lId })
  const earlyTicket = useEarlyTicket(cId, lId)
  const lockedBy = lockedByOf(error)
  const refused = !!lockedBy || accessExpiredOf(error)
  const { data: me } = useMeQuery()
  // the course tree (outline, opened marks, next item): only once the lecture opened (same licence check)
  const { data: tree } = useGetCourseTreeQuery(cId, { skip: !lecture })
  const opened = new Set(tree?.opened_lecture_ids ?? [])
  // lessons done (watched or marked, §24); null with an older API, which then counts the opened lectures
  const done = tree?.completed_lecture_ids ? new Set(tree.completed_lecture_ids) : null
  // quizzes / exams finished (a submitted attempt): the same done mark as a finished lecture; absent with an older API
  const doneAssessments = new Set(tree?.completed_assessment_ids ?? [])
  const unit = tree && lecture ? unitOf(tree, lecture.id) : null
  const unitTitle = unit?.kind === 'module' ? unit.item.title : null
  const chaptersOn = useFeature('lecture_chapters')
  const questionsOn = useFeature('interactive_questions')

  const crumbs: Crumb[] = [
    { label: t('nav.courses'), to: '/courses' },
    { label: course?.title ?? '…', to: `/courses/${cId}` },
    ...(unitTitle && unit ? [{ label: unitTitle, to: `/courses/${cId}/modules/${unit.item.id}` }] : []),
  ]
  const progress = tree ? lectureCounts(tree.items, done ?? opened) : null

  return (
    <FocusShellV2 bar={<FocusBar back={`/courses/${cId}`} crumbs={crumbs} progress={progress} />}>
      <div className="flex flex-col gap-6">
        {lecture ? (
          <PageHeader
            title={<span className="inline-flex flex-wrap items-center gap-3">
              {lecture.title}
              {unitTitle && <span data-unit-chip><Chip className="text-xs font-semibold">{unitTitle}</Chip></span>}
            </span>}
            meta={<>
              <Chip>{t('lecture.label')}</Chip>
              {lecture.duration_seconds ? (
                // the real length (finding #1): exact, as the player shows it
                <span className="inline-flex items-center gap-1.5" data-duration="seconds">
                  <Clock aria-hidden="true" className="h-4 w-4" />
                  <span className="sr-only">{t('lecture.length')}</span>
                  <span dir="ltr" className="tabular-nums">{formatClock(lecture.duration_seconds)}</span>
                </span>
              ) : lecture.duration ? (
                <span className="inline-flex items-center gap-1.5" data-duration="minutes">
                  <Clock aria-hidden="true" className="h-4 w-4" /> {t('lecture.minutes', { count: lecture.duration })}
                </span>
              ) : null}
            </>}
          />
        ) : (
          <PageHeader title={lockedBy ? t('locked.title') : accessExpiredOf(error) ? t('expired.title') : isError ? t('lecture.notFound') : '…'} />
        )}

        {isLoading && (
          <div className="flex flex-col gap-4" aria-busy="true">
            <Skeleton className="aspect-video w-full rounded-3xl" />
            <Skeleton className="h-24 w-full" />
          </div>
        )}

        {isError && <AccessProblem courseId={cId} error={error} v2 />}
        {isError && !refused && (
          <EmptyState
            icon={<BookOpen className="h-7 w-7" />}
            title={t('lecture.notFound')}
            action={<Link to={`/courses/${cId}`} className={buttonClass('outline')}>{t('lecture.backToCourse')}</Link>}
          />
        )}

        {lecture && (
          <div className="flex flex-wrap items-start gap-6">
            <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-5">
              <WatchProgressProvider courseId={cId} lectureId={lecture.id} progress={lecture.progress}>
              <PlaybackRenewal courseId={cId} lectureId={lecture.id} early={earlyTicket}>
                {chaptersOn || questionsOn ? (
                  <InteractiveLecturePlayer
                    key={lecture.id}
                    courseId={cId}
                    lectureId={lecture.id}
                    video={lecture.video}
                    watermark={watermarkText(me)}
                    chaptersOn={chaptersOn}
                    questionsOn={questionsOn}
                    v2
                  />
                ) : (
                  <ProtectedPlayer key={lecture.id} video={lecture.video} watermark={watermarkText(me)} raisedWatermark />
                )}
              </PlaybackRenewal>
              </WatchProgressProvider>

              {lecture.progress && <MarkDoneV2 courseId={cId} lectureId={lecture.id} progress={lecture.progress} />}

              <LessonTabs courseId={cId} description={lecture.description}
                files={unit ? leaves(unit.kind === 'module' ? unit.children : [unit]).filter((l) => l.kind === 'document') : []} />
            </div>

            <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-4 lg:max-w-[400px]">
              {tree && tree.items.length > 0 && (
                <Outline tree={tree} courseId={cId} lectureId={lecture.id} opened={opened} done={done} doneAssessments={doneAssessments} openUnit={unit?.placement_id ?? null} />
              )}
              {tree && <NextUp courseId={cId} next={nextAfter(tree, lecture.id)} />}
              {!tree && course && course.modules.length > 0 && (
                <Card className="flex flex-col gap-1 overflow-hidden pb-3">
                  <h2 id="lecture-course-content" className="m-0 border-b border-ui-line px-5 py-4 font-ui-display text-[18px] font-bold text-ui-ink">
                    {t('course.content')}
                  </h2>
                  <ul className="m-0 flex list-none flex-col gap-1 px-2 pt-2">
                    {course.modules.map((m) => (
                      <li key={m.id}>
                        <ListRow
                          icon={<Layers className="h-5 w-5" />}
                          title={m.title}
                          subtitle={t('course.lessons', { count: m.lecture_count })}
                          to={`/courses/${cId}/modules/${m.id}`}
                          className="p-2.5"
                        />
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              {!tree && (
                <Link to={`/courses/${cId}`} className={buttonClass('outline', 'w-full justify-between')}>
                  {t('lecture.backToCourseContent')}
                  <ChevronLeft aria-hidden="true" className="h-4 w-4 ltr:rotate-180" />
                </Link>
              )}
            </aside>
          </div>
        )}
      </div>
    </FocusShellV2>
  )
}

/** The focus layout's bar (Course board): back to the course, breadcrumb, the course progress (lessons done; with
 * an older API, lectures opened). */
function FocusBar({ back, crumbs, progress }: { back: string; crumbs: Crumb[]; progress: { opened: number; total: number } | null }) {
  const { t } = useTranslation()
  const pct = progress && progress.total > 0 ? Math.round((progress.opened / progress.total) * 100) : null
  return (
    <div data-focus-bar className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-ui-card px-4 py-3 shadow-ui-card">
      <div className="flex min-w-0 items-center gap-3">
        <Link to={back} aria-label={t('kit.back')}
          className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl border border-ui-line-strong bg-ui-card text-ui-ink-soft hover:text-ui-primary-ink">
          <ChevronRight aria-hidden="true" className="h-5 w-5 ltr:rotate-180" />
        </Link>
        <nav aria-label={t('kit.breadcrumb')} className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-ui-ink-muted">
          {crumbs.map((c, i) => (
            <span key={i} className="flex min-w-0 items-center gap-2">
              {i > 0 && <span aria-hidden="true">/</span>}
              {c.to && i < crumbs.length - 1
                ? <Link to={c.to} className="truncate hover:text-ui-primary-ink">{c.label}</Link>
                : <span className="truncate font-semibold text-ui-ink">{c.label}</span>}
            </span>
          ))}
        </nav>
      </div>
      {pct !== null && (
        <div data-course-progress className="flex w-full items-center gap-3 text-sm sm:w-72">
          <span className="flex-none text-ui-ink-soft">{t('lectureV2.courseProgress')}</span>
          <ProgressBar value={pct} label={t('lectureV2.courseProgress')} className="flex-1" />
          <b className="flex-none tabular-nums" dir="ltr">{pct}%</b>
        </div>
      )}
    </div>
  )
}

const minutesOf = (l: Leaf) => {
  const s = l.item.duration_seconds
  if (s) return Math.max(1, Math.round(s / 60))
  return l.item.duration ?? null
}

function leafLocked(leaf: Leaf): boolean {
  return !!(leaf as TreeNode).locked
}

/** One row of the outline: done mark / opened / current / not yet, files and exams with their own icon. `done` is
 * null with an older API: the opened lectures then carry the check, as before. */
function OutlineRow({ courseId, leaf, current, opened, done }: {
  courseId: number; leaf: Leaf; current: boolean; opened: boolean; done: boolean | null
}) {
  const { t } = useTranslation()
  const minutes = leaf.kind === 'lecture' ? minutesOf(leaf) : null
  const checked = done ?? opened
  const state = current ? 'current' : done ? 'done' : opened ? 'opened' : 'todo'
  const locked = leafLocked(leaf)
  const mark = locked
    ? <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ui-sunken text-ui-ink-muted"><Lock className="h-4 w-4" /></span>
    : leaf.kind === 'lecture'
    ? current
      ? <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ui-primary text-ui-on-primary"><Play className="h-3 w-3 fill-current" /></span>
      : checked
        ? <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ui-good-bg text-ui-good"><Check className="h-4 w-4" /></span>
        : opened
          ? <span className="block h-7 w-7 rounded-full border-2 border-ui-primary-ink/50" />
          : <span className="block h-7 w-7 rounded-full border-2 border-ui-line-strong" />
    : leaf.kind === 'assessment' && done
      ? <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ui-good-bg text-ui-good"><Check className="h-4 w-4" /></span>
      : <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ui-tint-accent text-ui-accent-ink">
          {leaf.kind === 'assessment' ? <ClipboardCheck className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
        </span>
  return (
    <li>
      <Link to={leafPath(courseId, leaf)} aria-current={current ? 'page' : undefined}
        data-outline-row={leaf.kind} data-state={locked ? 'locked' : state}
        className={cn('flex items-center gap-3 rounded-2xl px-3 py-2.5 text-[14.5px] transition-colors hover:bg-ui-sunken',
          current && 'bg-ui-sunken font-semibold text-ui-primary-ink')}>
        <span aria-hidden="true" className="flex-none">{mark}</span>
        <span className="min-w-0 flex-1 truncate" dir="auto">{leaf.item.title}</span>
        {locked && <span className="sr-only">{t('locked.badge')}</span>}
        {current && <span className="sr-only">{t('lectureV2.current')}</span>}
        {!current && done && <span className="sr-only">{t('lectureV2.done')}</span>}
        {!current && !done && opened && <span className="sr-only">{t('lectureV2.opened')}</span>}
        {minutes !== null && <span className="flex-none text-xs text-ui-ink-muted">{t('lectureV2.minutes', { count: minutes })}</span>}
        {leaf.kind === 'assessment' && leaf.item.question_count !== undefined && (
          <Chip tone="warn" className="flex-none text-xs">{t('lectureV2.questions', { count: leaf.item.question_count })}</Chip>
        )}
      </Link>
    </li>
  )
}

/** "محتوى الكورس": each unit folds open; the lecture's own unit is open, with lectures opened / all. */
function Outline({ tree, courseId, lectureId, opened, done, doneAssessments, openUnit }: {
  tree: CourseTree; courseId: number; lectureId: number; opened: ReadonlySet<number>; done: ReadonlySet<number> | null
  doneAssessments: ReadonlySet<number>; openUnit: number | null
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set(openUnit === null ? [] : [openUnit]))
  const toggle = (id: number) => setOpen((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const row = (l: Leaf) => (
    <OutlineRow key={l.placement_id} courseId={courseId} leaf={l} opened={l.kind === 'lecture' && opened.has(l.item.id)}
      done={done ? (l.kind === 'lecture' ? done.has(l.item.id) : l.kind === 'assessment' && doneAssessments.has(l.item.id)) : null}
      current={l.kind === 'lecture' && l.item.id === lectureId} />
  )
  const unitRow = (u: TreeNode, i: number) => {
    const isOpen = open.has(u.placement_id)
    const counts = lectureCounts(u.children, done ?? opened)
    const bodyId = `outline-unit-${u.placement_id}`
    return (
      <li key={u.placement_id} className="border-t border-ui-line first:border-t-0">
        <button type="button" onClick={() => toggle(u.placement_id)} aria-expanded={isOpen} aria-controls={bodyId}
          className={cn('flex w-full items-center gap-3 px-5 py-4 text-start transition-colors hover:bg-ui-sunken', isOpen && 'bg-ui-sunken')}>
          <span className="min-w-0 flex-1 truncate font-bold text-ui-ink" dir="auto">
            <span className="tabular-nums" dir="ltr">{String(i + 1).padStart(2, '0')}</span>: {u.item.title}
          </span>
          <span className="flex-none text-xs text-ui-ink-muted">
            {counts.total > 0 && counts.opened > 0
              ? t(done ? 'lectureV2.doneOf' : 'lectureV2.openedOf', { opened: counts.opened, done: counts.opened, total: counts.total })
              : t('course.lessons', { count: counts.total })}
          </span>
          <ChevronDown aria-hidden="true" className={cn('h-4 w-4 flex-none text-ui-ink-muted transition-transform', isOpen && 'rotate-180')} />
        </button>
        {isOpen && <ul id={bodyId} className="m-0 flex list-none flex-col gap-1 px-2 pb-3 pt-1">{leaves(u.children).map(row)}</ul>}
      </li>
    )
  }
  let unitIndex = 0
  return (
    <Card data-outline className="flex flex-col overflow-hidden">
      <h2 id="lecture-course-content" className="m-0 border-b border-ui-line px-5 py-4 font-ui-display text-[18px] font-bold text-ui-ink">
        {t('course.content')}
      </h2>
      <ul className="m-0 flex list-none flex-col p-0">
        {tree.items.map((n) => (n.kind === 'module'
          ? unitRow(n, unitIndex++)
          : <li key={n.placement_id} className="border-t border-ui-line px-2 py-1 first:border-t-0"><ul className="m-0 list-none p-0">{row(n as Leaf)}</ul></li>))}
      </ul>
    </Card>
  )
}

/** The item after this lecture in course order (board: "بعد الدرس ده"). Due dates arrive with plan PR 7. */
function NextUp({ courseId, next }: { courseId: number; next: Leaf | null }) {
  const { t } = useTranslation()
  if (!next) return null
  const Icon = next.kind === 'assessment' ? ClipboardCheck : next.kind === 'document' ? FileText : Play
  return (
    <Link to={leafPath(courseId, next)} data-next-up={next.kind}
      className="flex items-center gap-4 rounded-3xl bg-ui-primary p-5 text-ui-on-primary hover:opacity-95">
      <span aria-hidden="true" className="flex h-12 w-12 flex-none items-center justify-center rounded-2xl bg-ui-accent text-ui-on-accent">
        <Icon className="h-5 w-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-xs opacity-80">{t('lectureV2.nextUp')} · {t(`lectureV2.kind_${next.kind}`)}</span>
        <span className="truncate font-bold" dir="auto">{next.item.title}</span>
      </span>
      <ChevronLeft aria-hidden="true" className="h-4 w-4 flex-none ltr:rotate-180" />
    </Link>
  )
}

/** Tabs "عن الدرس" / "ملفات الدرس" (the files of the lecture's unit); a tab with nothing to show is left out. */
function LessonTabs({ courseId, description, files }: { courseId: number; description: string; files: Leaf[] }) {
  const { t } = useTranslation()
  const tabs = [
    ...(description ? [{ key: 'about', label: t('lectureV2.about') }] : []),
    ...(files.length > 0 ? [{ key: 'files', label: t('lectureV2.files') }] : []),
  ]
  const [picked, setPicked] = useState<string | null>(null)
  if (tabs.length === 0) return null
  const active = tabs.some((x) => x.key === picked) ? picked! : tabs[0].key
  return (
    <Card data-lesson-tabs className="flex flex-col gap-4 p-6">
      <div role="tablist" aria-label={t('lectureV2.about')} className="flex gap-6 border-b border-ui-line">
        {tabs.map((x) => (
          <button key={x.key} type="button" role="tab" id={`lesson-tab-${x.key}`} aria-selected={active === x.key}
            aria-controls={`lesson-panel-${x.key}`} onClick={() => setPicked(x.key)}
            className={cn('-mb-px border-b-2 pb-3 text-[15px] font-semibold transition-colors',
              active === x.key ? 'border-ui-primary-ink text-ui-primary-ink' : 'border-transparent text-ui-ink-muted hover:text-ui-ink')}>
            {x.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`lesson-panel-${active}`} aria-labelledby={`lesson-tab-${active}`}>
        {active === 'about'
          ? <p className="m-0 whitespace-pre-line text-[15px] leading-[1.9] text-ui-ink-soft">{description}</p>
          : <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {files.map((f) => (
                <li key={f.placement_id}>
                  <Link to={leafPath(courseId, f)} className="flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-ui-sunken">
                    <FileText aria-hidden="true" className="h-4 w-4 flex-none text-ui-accent-ink" />
                    <span className="truncate" dir="auto">{f.item.title}</span>
                  </Link>
                </li>
              ))}
            </ul>}
      </div>
    </Card>
  )
}
