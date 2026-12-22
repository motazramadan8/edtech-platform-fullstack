/**
 * The details and price tabs of the redesigned course builder. One draft for both tabs, saved by the header's
 * Save with exactly the PATCH the current "Save details" sends (CourseBuilderPage.tsx CourseDetailsEditor); the
 * image and the audience keep their own calls, as there.
 */
import { useRef, useState } from "react";
import { ImageIcon, Plus, Trash2, Upload } from "lucide-react";
import { t } from "@/i18n";
import { useConfirm } from "@/lib/confirm";
import { currencyLabel, formatMoney } from "@/lib/money";
import { useGetEducationSystemsQuery, useGetEnglishLevelsQuery } from "@/services/settingsApi";
import { useUpdateCourseMutation, useUploadCourseThumbnailMutation } from "@/services/coursesApi";
import { apiErrorMessage } from "@/services/libraryApi";
import type { Course } from "@/types";
import type { Audience } from "@/types/library";
import { GRADES } from "@/types/library";
import { IMAGE_TYPES, INPUT, MAX_IMAGE_MB } from "./styles";
import type { CourseDraft } from "./useCourseDraft";
import { Alert, Btn, Card, CardTitle, Field, Muted, Status } from "./ui";
import { WriteAction } from "@/components/WriteAction";

export function DetailsTab({ course, d }: { course: Course; d: CourseDraft }) {
  const { data: levels = [] } = useGetEnglishLevelsQuery();
  if (!d.draft) return null;
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card>
        <CardTitle>{t("courseBuilder.courseDetails")}</CardTitle>
        <div className="flex flex-col gap-4 p-5">
          <Field label={t("courseBuilder.title")}><input className={INPUT} value={d.draft.title} onChange={(e) => d.set({ title: e.target.value })} /></Field>
          <Field label={t("courseBuilder.description")}>
            <textarea className={`${INPUT} h-auto py-2.5`} rows={4} value={d.draft.description} onChange={(e) => d.set({ description: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("courseBuilder.englishLevelOptional")}>
              <select className={INPUT} value={d.draft.level} onChange={(e) => d.set({ level: e.target.value })}>
                <option value="">{t("courseBuilder.anyLevel")}</option>
                {levels.map((l) => <option key={l.id} value={l.id}>{l.name_ar}{l.name_en ? ` · ${l.name_en}` : ""}</option>)}
              </select>
            </Field>
            <Field label={t("courseBuilder.displayOrder")} hint={t("courseBuilder.lowerNumbersAppearFirst")}>
              <input className={INPUT} type="number" min={0} value={d.draft.order} onChange={(e) => d.set({ order: e.target.value })} />
            </Field>
          </div>
          <Muted>{t("courseBuilderV2.saveHint")}</Muted>
        </div>
      </Card>
      <div className="flex flex-col gap-4">
        <ImageCard courseId={course.id} thumbnail={course.thumbnail} />
        <AudienceCard courseId={course.id}
          initial={(course as unknown as { audiences?: Audience[] }).audiences ?? []}
          allSystems={!!(course as unknown as { is_for_all_systems?: boolean }).is_for_all_systems} />
      </div>
    </div>
  );
}

export function PriceTab({ d }: { d: CourseDraft }) {
  if (!d.draft) return null;
  return (
    <Card className="max-w-xl">
      <CardTitle>{t("courseBuilderV2.tab.price")}</CardTitle>
      <div className="flex flex-col gap-4 p-5">
        <Field label={t("common.priceLabel", { currency: currencyLabel() })} error={d.priceError}
          hint={d.priceNum > 0 ? t("courseBuilderV2.priceHintPaid", { price: formatMoney(d.priceNum) }) : t("courseBuilderV2.priceHintFree")}>
          <input className={INPUT} type="number" min={0} step="0.01" inputMode="decimal" dir="ltr" value={d.draft.price}
            onChange={(e) => d.set({ price: e.target.value })} aria-invalid={!!d.priceError} />
        </Field>
        {d.accessAvailable && d.priceNum > 0 && (
          <Field label={t("courseBuilderV2.accessLabel")} error={d.accessError ?? undefined} hint={t("courseBuilderV2.accessHint")}>
            <div className="flex flex-col gap-2" data-access-limit>
              <select className={INPUT} value={d.draft.accessMode} onChange={(e) => d.set({ accessMode: e.target.value as typeof d.draft.accessMode })}>
                <option value="lifetime">{t("courseBuilderV2.accessLifetime")}</option>
                <option value="days">{t("courseBuilderV2.accessDays")}</option>
                <option value="until">{t("courseBuilderV2.accessUntil")}</option>
              </select>
              {d.draft.accessMode === "days" && (
                <input className={INPUT} type="number" min={1} step={1} inputMode="numeric" dir="ltr" aria-label={t("courseBuilderV2.accessDays")}
                  value={d.draft.accessDays} onChange={(e) => d.set({ accessDays: e.target.value })} />
              )}
              {d.draft.accessMode === "until" && (
                <input className={INPUT} type="date" dir="ltr" aria-label={t("courseBuilderV2.accessUntil")}
                  value={d.draft.accessUntil} onChange={(e) => d.set({ accessUntil: e.target.value })} />
              )}
            </div>
          </Field>
        )}
        <Muted>{t("courseBuilderV2.saveHint")}</Muted>
      </div>
    </Card>
  );
}

/* The same upload / remove calls and file checks as CourseImageEditor. */
function ImageCard({ courseId, thumbnail }: { courseId: number; thumbnail: string | null }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();
  const [upload, { isLoading }] = useUploadCourseThumbnailMutation();
  const [error, setError] = useState<string | null>(null);

  async function send(value: File | "") {
    setError(null);
    const fd = new FormData();
    fd.append("thumbnail", value);
    try {
      await upload({ id: courseId, formData: fd }).unwrap();
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  }

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) { setError(t("courseBuilder.unsupportedFileTypeUseJpg")); return; }
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) { setError(t("courseBuilderV2.imageTooLarge", { mb: MAX_IMAGE_MB })); return; }
    send(file);
  }

  return (
    <Card>
      <CardTitle actions={<>
        <WriteAction><Btn size="sm" tone="primary" disabled={isLoading} onClick={() => inputRef.current?.click()}>
          <Upload size={14} aria-hidden="true" /> {isLoading ? t("courseBuilderV2.uploading") : thumbnail ? t("courseBuilderV2.replaceImage") : t("courseBuilderV2.uploadImage")}
        </Btn></WriteAction>
        {thumbnail && (
          <WriteAction><Btn size="sm" tone="danger" disabled={isLoading} onClick={async () => {
            if (await confirm({ title: t("courseBuilder.removeTheCourseImage"), message: t("courseBuilder.studentsWillSeeTheDefault"), confirmLabel: t("courseBuilder.removeImage"), tone: "danger" })) send("");
          }}>
            <Trash2 size={14} aria-hidden="true" /> {t("courseBuilder.remove")}
          </Btn></WriteAction>
        )}
      </>}>{t("courseBuilder.courseImage")}</CardTitle>
      <div className="flex flex-col gap-3 p-5">
        <Alert message={error} />
        <div className="flex flex-wrap items-center gap-4">
          <WriteAction><button type="button" onClick={() => inputRef.current?.click()} disabled={isLoading}
            aria-label={thumbnail ? t("courseBuilderV2.replaceImage") : t("courseBuilderV2.uploadImage")}
            className="flex aspect-video w-56 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed border-ui-line-strong bg-ui-tint-primary p-0 disabled:opacity-60">
            {thumbnail
              ? <img src={thumbnail} alt={t("courseBuilder.course")} className="block h-full w-full object-cover" />
              : <span className="flex flex-col items-center gap-1.5 text-xs text-ui-ink-muted"><ImageIcon size={22} aria-hidden="true" /> {t("courseBuilder.noImageYet")}</span>}
          </button></WriteAction>
          <Muted className="max-w-xs leading-relaxed">{t("courseBuilderV2.imageHint", { mb: MAX_IMAGE_MB })}</Muted>
        </div>
      </div>
      <input ref={inputRef} type="file" accept={IMAGE_TYPES.join(",")} hidden onChange={onPick} />
    </Card>
  );
}

/* The same PATCH as AudienceEditor. */
function AudienceCard({ courseId, initial, allSystems }: { courseId: number; initial: Audience[]; allSystems: boolean }) {
  const { data: systems = [] } = useGetEducationSystemsQuery();
  const [rows, setRows] = useState<Audience[]>(initial);
  const [forAll, setForAll] = useState(allSystems);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [update, { isLoading }] = useUpdateCourseMutation();

  async function save() {
    setError(null); setMsg(null);
    try {
      await update({ id: courseId, is_for_all_systems: forAll,
        audiences: rows.map((r) => ({ education_system: r.education_system, academic_grade: r.academic_grade })) } as never).unwrap();
      setMsg(t("courseBuilder.audienceSaved"));
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <Card>
      <CardTitle actions={<WriteAction><Btn size="sm" tone="primary" disabled={isLoading} onClick={save}>{t("courseBuilder.saveAudience")}</Btn></WriteAction>}>
        {t("courseBuilder.audience")}
      </CardTitle>
      <div className="flex flex-col gap-3 p-5">
        <Alert message={error} />
        <Status>{msg}</Status>
        <label className="flex items-center gap-2 text-sm text-ui-ink">
          <input type="checkbox" className="h-4 w-4 accent-ui-primary" checked={forAll} onChange={(e) => setForAll(e.target.checked)} /> {t("courseBuilder.visibleToEveryStudentAll")}
        </label>
        {!forAll && (
          <>
            {rows.map((r, i) => (
              <div key={i} className="flex gap-2">
                <select className={INPUT} aria-label={t("courseBuilderV2.system")} value={r.education_system}
                  onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, education_system: Number(e.target.value) } : x))}>
                  {systems.map((s) => <option key={s.id} value={s.id}>{s.name_ar} / {s.name_en}</option>)}
                </select>
                <select className={INPUT} aria-label={t("courseBuilderV2.grade")} value={r.academic_grade}
                  onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, academic_grade: e.target.value } : x))}>
                  {GRADES.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
                </select>
                <WriteAction><Btn size="icon" tone="danger" className="h-10 w-10" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={t("courseBuilder.removeAudience")}><Trash2 size={14} /></Btn></WriteAction>
              </div>
            ))}
            <WriteAction><Btn size="sm" className="self-start" disabled={!systems.length}
              onClick={() => setRows([...rows, { education_system: systems[0]?.id, academic_grade: "" }])}>
              <Plus size={14} aria-hidden="true" /> {t("courseBuilder.addSystemGrade")}
            </Btn></WriteAction>
          </>
        )}
      </div>
    </Card>
  );
}
