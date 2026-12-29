/**
 * AI Speaking Reviewer: minutes and usage (screen 57, staff_ui_v2). The pool's standing, the default minutes per
 * student, extra minutes for one student, the teacher's switch for the students' "My usage" page, what happens when
 * a student runs out during an exam, and the students whose Speaking is paused. "Request more minutes" opens screen 58.
 *
 * The route sits behind the signed feature `ai_speaking` (FeatureRoute) and the speaking area; every call here is
 * made only inside it. Writing needs courses.change_course (the server re-checks).
 */
import { useMemo, useState } from "react";
import { AlertTriangle, Clock, Info, Plus, Sparkles, Users } from "lucide-react";
import { Navigate } from "react-router-dom";
import { t } from "@/i18n";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { usePermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { StaffSurface } from "@/components/StaffSurface";
import { Alert, Btn, Card, Chip, Field, Input, Select, StaffTopBar, Status } from "@/components/kit/ui";
import { FOCUS } from "@/components/kit/styles";
import { Meter } from "@/components/kit/list";
import { WriteAction } from "@/components/WriteAction";
import { apiErrorMessage } from "@/services/academicApi";
import {
  useGetSpeakingPoolQuery, useGetSpeakingSettingsQuery, useListSpeakingExtraRequestsQuery, useListSpeakingStudentsQuery,
  useSetSpeakingStudentLimitMutation, useUpdateSpeakingSettingsMutation, type OutOfMinutesPolicy, type SpeakingSettings, type SpeakingStudentRow,
} from "@/services/speakingApi";
import { fmt, minutesText, renewalDay } from "./format";
import { RequestMinutesDialog } from "./RequestMinutesDialog";

const POLICIES: OutOfMinutesPolicy[] = ["remove_from_total", "zero", "teacher_decides"];
const DEFAULT_POLICY: OutOfMinutesPolicy = "remove_from_total";

function Tile({ label, value, sub, ltr = true }: { label: string; value: string; sub: string; ltr?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl border border-ui-line bg-ui-card px-5 py-[18px]">
      <span className="text-[13px] text-ui-ink-muted">{label}</span>
      <bdi dir={ltr ? "ltr" : undefined} className="font-ui-display text-[28px] font-bold tabular-nums text-ui-ink">{value}</bdi>
      <span className="text-[12.5px] text-ui-ink-muted">{sub}</span>
    </div>
  );
}

function SectionTitle({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5">
      {icon && <span aria-hidden="true" className="text-ui-primary-ink">{icon}</span>}
      <h2 className="m-0 font-ui-display text-[15px] font-bold text-ui-ink">{children}</h2>
    </div>
  );
}

/** A number box with a unit inside, as the boards draw it ("20 min", "+10 min"). */
function UnitInput({ value, onChange, unit, label, min, id, prefix }: { value: string; onChange: (v: string) => void; unit: string; label: string; min?: number; id?: string; prefix?: string }) {
  return (
    <div className="flex h-10 w-full items-center gap-2 rounded-xl border border-ui-line-strong bg-ui-card px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ui-primary-ink">
      {prefix && <span aria-hidden="true" dir="ltr" className="-me-1.5 text-sm font-medium text-ui-ink">{prefix}</span>}
      <input id={id} type="number" inputMode="numeric" min={min} dir="ltr" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm font-medium tabular-nums text-ui-ink outline-none" />
      <span className="text-[12.5px] text-ui-ink-muted">{unit}</span>
    </div>
  );
}

function Note({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl bg-ui-sunken px-3.5 py-[11px] text-[13px] leading-[1.65] text-ui-ink-soft">
      <span aria-hidden="true" className="mt-1 shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}

function Initial({ name }: { name: string }) {
  return <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-ui-tint-primary text-sm font-bold text-ui-primary-ink">{(name.trim()[0] ?? "?").toUpperCase()}</span>;
}

/**
 * The staff_ui_v2 switch (docs/design/redesign.md §6.2). The Speaking screens exist in the redesign only: a client
 * still on the current screens has no entry to them, and a typed address goes back to the overview.
 */
export function AiMinutesPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return null;
  if (version !== "v2") return <Navigate to="/" replace />;
  return <AiMinutesBody />;
}

function AiMinutesBody() {
  const { can } = usePermissions();
  const canWrite = can("courses.change_course");
  const { data: pool } = useGetSpeakingPoolQuery();
  const { data: settings } = useGetSpeakingSettingsQuery();
  const [search, setSearch] = useState("");
  const { data: studentsPage } = useListSpeakingStudentsQuery(search.trim() ? { search: search.trim() } : undefined);
  const students = useMemo(() => studentsPage?.results ?? [], [studentsPage]);
  const { data: requestsData } = useListSpeakingExtraRequestsQuery();
  const requests = requestsData?.results ?? [];
  const [saveSettings] = useUpdateSpeakingSettingsMutation();
  const [setLimit] = useSetSpeakingStudentLimitMutation();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pending = requests.find((r) => r.status === "pending");
  const ranOut = useMemo(() => students.filter((s) => s.remaining_minutes !== null && s.remaining_minutes <= 0), [students]);
  const total = pool?.limit_minutes ?? 0;
  const pct = total ? Math.min(100, Math.round(((pool?.used_minutes ?? 0) / total) * 100)) : 0;

  async function run(p: Promise<unknown>, done: string) {
    setError(null); setNotice(null);
    try { await p; setNotice(done); } catch (e) { setError(apiErrorMessage(e, t("aiSpeaking.failed"))); }
  }

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" data-screen="ai-speaking-v2" className="flex flex-1 flex-col">
        <StaffTopBar title={t("aiSpeaking.title")} eyebrow={t("aiSpeaking.eyebrow")}
          actions={canWrite ? (
            <WriteAction><Btn tone="primary" data-action="request-minutes" onClick={() => setAsking(true)}><Plus size={16} aria-hidden="true" /> {t("aiSpeaking.requestMore")}</Btn></WriteAction>
          ) : undefined} />
        <div className="flex flex-col gap-4 px-7 py-6">
          <Alert message={error} />
          <Status>{notice}</Status>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" data-tiles>
            <Tile label={t("aiSpeaking.monthlyPool")} value={minutesText(pool?.limit_minutes)} sub={t("aiSpeaking.minutes")} />
            <Tile label={t("aiSpeaking.used")} value={minutesText(pool?.used_minutes)} sub={`${pct}%`} />
            <Tile label={t("aiSpeaking.left")} value={minutesText(pool?.remaining_minutes)} sub={t("aiSpeaking.minutes")} />
            <Tile label={t("aiSpeaking.renews")} value={pool?.resets_on ? renewalDay(pool.resets_on) : "—"} sub={t("aiSpeaking.renewalDay")} ltr={false} />
          </div>

          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
            <div className="flex min-w-0 flex-col gap-4">
              <Card className="flex flex-col gap-3.5 p-5">
                <SectionTitle icon={<Sparkles size={18} />}>{t("aiSpeaking.pool")}</SectionTitle>
                <Meter pct={pct} label={t("aiSpeaking.poolMeter")} className="h-2.5" />
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-[13px] text-ui-ink-soft">{t("aiSpeaking.poolUsed", { used: fmt(pool?.used_minutes ?? 0), total: fmt(total) })}</span>
                  {canWrite && (
                    <span className="ms-auto"><WriteAction><Btn onClick={() => setAsking(true)}><Plus size={16} aria-hidden="true" /> {t("aiSpeaking.requestMore")}</Btn></WriteAction></span>
                  )}
                </div>
                {pending && (
                  <Note icon={<Clock size={15} />}>
                    {t("aiSpeaking.pendingRequest", { minutes: fmt(Math.round(pending.ms / 60000)), date: renewalDay(pending.created_at) })}
                  </Note>
                )}
                <Note icon={<Info size={15} />}>{t("aiSpeaking.renewalNote")}</Note>
              </Card>

              <PolicyCard settings={settings} canWrite={canWrite} onSave={(policy) => run(saveSettings({ out_of_minutes_policy: policy }).unwrap(), t("aiSpeaking.saved"))} />

              <Card className="flex flex-col gap-3.5 p-5">
                <SectionTitle icon={<Users size={18} />}>{t("aiSpeaking.ranOut")}</SectionTitle>
                <RanOutTable rows={ranOut} />
                <span className="text-[12.5px] text-ui-ink-muted">{t("aiSpeaking.ranOutNote")}</span>
              </Card>
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              <DefaultMinutesCard settings={settings} canWrite={canWrite}
                onSave={(minutes) => run(saveSettings({ default_student_minutes: minutes }).unwrap(), t("aiSpeaking.saved"))} />
              <ExtraMinutesCard students={students} search={search} onSearch={setSearch} fallback={settings?.default_student_minutes ?? 0} canWrite={canWrite}
                onAdd={(userId, minutes) => run(setLimit({ userId, minutes }).unwrap(), t("aiSpeaking.extraAdded"))} />
              <Card className="flex flex-col gap-3.5 p-5">
                <SectionTitle>{t("aiSpeaking.studentView")}</SectionTitle>
                <div className="flex items-center gap-3.5">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span id="usage-switch-label" className="text-sm font-semibold text-ui-ink">{t("aiSpeaking.showUsage")}</span>
                    <span className="text-[12.5px] leading-relaxed text-ui-ink-muted">{t("aiSpeaking.showUsageHint")}</span>
                  </div>
                  <WriteAction when={canWrite}>
                    <button type="button" role="switch" aria-checked={!!settings?.show_usage_page} aria-labelledby="usage-switch-label" disabled={!settings}
                      onClick={() => run(saveSettings({ show_usage_page: !settings?.show_usage_page }).unwrap(), t("aiSpeaking.saved"))}
                      className={cn("relative h-7 w-[46px] shrink-0 cursor-pointer rounded-full border-0 p-0 transition disabled:cursor-not-allowed disabled:opacity-50", FOCUS,
                        settings?.show_usage_page ? "bg-ui-good" : "bg-ui-line-strong")}>
                      <span aria-hidden="true" className={cn("absolute top-[3px] size-[22px] rounded-full bg-ui-card shadow-sm transition-all", settings?.show_usage_page ? "end-[3px]" : "start-[3px]")} />
                    </button>
                  </WriteAction>
                </div>
              </Card>
            </div>
          </div>
        </div>
      </div>
      {asking && <RequestMinutesDialog onClose={() => setAsking(false)} onSent={() => setNotice(t("aiSpeaking.requestSent"))} />}
    </StaffSurface>
  );
}

/* ── The out-of-minutes setting ─────────────────────────────────────── */
function PolicyCard({ settings, canWrite, onSave }: { settings: SpeakingSettings | undefined; canWrite: boolean; onSave: (p: OutOfMinutesPolicy) => void }) {
  const [picked, setPicked] = useState<OutOfMinutesPolicy | null>(null);
  const value = picked ?? settings?.out_of_minutes_policy ?? DEFAULT_POLICY;
  return (
    <Card className="flex flex-col gap-3.5 p-5">
      <SectionTitle icon={<AlertTriangle size={18} />}>{t("aiSpeaking.policyTitle")}</SectionTitle>
      <span className="text-[13.5px] text-ui-ink-soft" id="policy-label">{t("aiSpeaking.policyLead")}</span>
      <div role="radiogroup" aria-labelledby="policy-label" className="flex flex-col gap-3.5">
        {POLICIES.map((p) => {
          const on = value === p;
          return (
            <label key={p} data-policy={p} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border-[1.5px] px-3.5 py-3",
              on ? "border-ui-primary-ink bg-ui-tint-primary" : "border-ui-line bg-ui-card hover:bg-ui-sunken", "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ui-primary-ink")}>
              <input type="radio" name="policy" value={p} checked={on} disabled={!canWrite} onChange={() => setPicked(p)} className="peer sr-only" />
              <span aria-hidden="true" className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-[1.5px]", on ? "border-ui-primary-ink" : "border-ui-line-strong")}>
                {on && <span className="size-[9px] rounded-full bg-ui-primary-ink" />}
              </span>
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ui-ink">
                  {t(`aiSpeaking.policy.${p}`)}
                  {p === DEFAULT_POLICY && <Chip tone="primary">{t("aiSpeaking.default")}</Chip>}
                </span>
                <span className="text-[12.5px] leading-normal text-ui-ink-muted">{t(`aiSpeaking.policyHint.${p}`)}</span>
              </span>
            </label>
          );
        })}
      </div>
      {canWrite && (
        <div className="flex justify-end">
          <WriteAction><Btn disabled={!settings} onClick={() => { onSave(value); setPicked(null); }}>{t("aiSpeaking.saveSetting")}</Btn></WriteAction>
        </div>
      )}
    </Card>
  );
}

/* ── Students whose Speaking is paused ──────────────────────────────── */
function RanOutTable({ rows }: { rows: SpeakingStudentRow[] }) {
  if (!rows.length) return <p className="m-0 rounded-xl border border-ui-line px-4 py-6 text-center text-[13px] text-ui-ink-muted">{t("aiSpeaking.ranOutNone")}</p>;
  return (
    <div className="overflow-hidden rounded-2xl border border-ui-line">
      <table className="w-full border-collapse text-start">
        <caption className="sr-only">{t("aiSpeaking.ranOut")}</caption>
        <thead>
          <tr className="h-11 bg-ui-sunken text-[12.5px] font-semibold text-ui-ink-muted">
            <th scope="col" className="px-4 text-start font-semibold">{t("aiSpeaking.student")}</th>
            <th scope="col" className="px-3 text-start font-semibold">{t("aiSpeaking.usedAllowed")}</th>
            <th scope="col" className="w-[150px] px-3 text-start font-semibold">{t("aiSpeaking.status")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.user_id} data-student={s.user_id} className="min-h-[58px] border-t border-ui-line">
              <td className="px-4 py-2.5">
                <span className="flex items-center gap-2.5"><Initial name={s.name} /><span dir="auto" className="text-sm font-semibold text-ui-ink">{s.name}</span></span>
              </td>
              <td className="px-3 py-2.5"><bdi dir="ltr" className="text-[13.5px] font-medium tabular-nums text-ui-ink-soft">{minutesText(s.used_minutes)} / {minutesText(s.limit_minutes)}</bdi></td>
              <td className="px-3 py-2.5"><Chip tone="warn" dot>{t("aiSpeaking.paused")}</Chip></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ── Default minutes per student ────────────────────────────────────── */
function DefaultMinutesCard({ settings, canWrite, onSave }: { settings: SpeakingSettings | undefined; canWrite: boolean; onSave: (m: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const value = typed ?? String(settings?.default_student_minutes ?? "");
  const minutes = Number(value);
  const valid = value !== "" && Number.isInteger(minutes) && minutes >= 1;
  return (
    <Card className="flex flex-col gap-3.5 p-5">
      <SectionTitle>{t("aiSpeaking.perStudentTitle")}</SectionTitle>
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <Field label={t("aiSpeaking.defaultForEvery")}>
            <UnitInput value={value} onChange={setTyped} unit={t("aiSpeaking.minShortUnit")} label={t("aiSpeaking.defaultForEvery")} min={1} />
          </Field>
        </div>
        {canWrite && <WriteAction><Btn disabled={!settings || !valid} onClick={() => { onSave(minutes); setTyped(null); }}>{t("aiSpeaking.save")}</Btn></WriteAction>}
      </div>
    </Card>
  );
}

/* ── Extra minutes for one student ──────────────────────────────────── */
function ExtraMinutesCard({ students, search, onSearch, fallback, canWrite, onAdd }: { students: SpeakingStudentRow[]; search: string; onSearch: (v: string) => void; fallback: number; canWrite: boolean; onAdd: (userId: number, minutes: number) => void }) {
  const [userId, setUserId] = useState("");
  const [add, setAdd] = useState("10");
  const selected = students.find((s) => String(s.user_id) === userId) ?? students[0];
  const minutes = Number(add);
  const valid = Number.isInteger(minutes) && minutes > 0;
  return (
    <Card className="flex flex-col gap-3.5 p-5">
      <SectionTitle>{t("aiSpeaking.extraTitle")}</SectionTitle>
      <Field label={t("aiSpeaking.searchStudent")}>
        <Input value={search} onChange={(e) => onSearch(e.target.value)} dir="auto" />
      </Field>
      <Field label={t("aiSpeaking.student")}>
        <Select value={selected ? String(selected.user_id) : ""} onChange={(e) => setUserId(e.target.value)} disabled={!students.length}>
          {students.map((s) => <option key={s.user_id} value={s.user_id}>{s.name}</option>)}
        </Select>
      </Field>
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <Field label={t("aiSpeaking.add")}>
            <UnitInput value={add} onChange={setAdd} unit={t("aiSpeaking.minShortUnit")} label={t("aiSpeaking.add")} min={1} prefix="+" />
          </Field>
        </div>
        {canWrite && (
          <WriteAction>
            <Btn disabled={!selected || !valid} onClick={() => selected && onAdd(selected.user_id, (selected.limit_minutes ?? fallback) + minutes)}>{t("aiSpeaking.addMinutes")}</Btn>
          </WriteAction>
        )}
      </div>
      <span className="text-[12.5px] leading-relaxed text-ui-ink-muted">{t("aiSpeaking.extraNote")}</span>
    </Card>
  );
}
