/**
 * The exam-locks tab of the course builder: the teacher picks which exam controls which items (backend
 * courses/locks.py). Off by default: a course with no rule is unchanged. A rule can be switched off any time, and a
 * single student can be let through with an exception that needs a reason and is kept as a log.
 */
import { useMemo, useState } from "react";
import { Lock, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { formatDate } from "@/lib/dates";
import { useConfirm } from "@/lib/confirm";
import { useGetCourseTreeQuery } from "@/services/libraryApi";
import { useGetEnrollmentsQuery } from "@/services/coursesApi";
import { apiErrorMessage } from "@/services/libraryApi";
import {
  useAddLockOverrideMutation, useCreateLockMutation, useDeleteLockMutation, useGetCourseLocksQuery,
  useGetLockOverridesQuery, useRevokeLockOverrideMutation, useUpdateLockMutation, type LockKind, type LockRule,
} from "@/services/locksApi";
import type { StaffTreeNode } from "@/types/library";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";
import { INPUT } from "./styles";
import { Alert, Btn, Card, CardTitle, Chip, Muted } from "./ui";

interface Flat { kind: LockKind; id: number; title: string; depth: number }

/** Every item of the course tree in reading order, with its depth (units keep their children under them). */
export function flattenTree(nodes: StaffTreeNode[], depth = 0, out: Flat[] = []): Flat[] {
  for (const n of nodes) {
    out.push({ kind: n.kind, id: n.item.id, title: n.item.title, depth });
    if (n.kind === "module") flattenTree(n.children, depth + 1, out);
  }
  return out;
}

const key = (k: { kind: LockKind; id: number }) => `${k.kind}:${k.id}`;

export function LocksTab({ courseId }: { courseId: number }) {
  const { data: rules = [], isLoading } = useGetCourseLocksQuery(courseId);
  const { data: tree } = useGetCourseTreeQuery(courseId);
  const flat = useMemo(() => flattenTree(tree?.items ?? []), [tree]);
  const exams = flat.filter((f) => f.kind === "assessment");
  const [create, { isLoading: creating }] = useCreateLockMutation();
  const [exam, setExam] = useState("");
  const [pct, setPct] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const readOnly = useReadOnly();
  const free = exams.filter((e) => !rules.some((r) => r.assessment === e.id));

  async function onCreate() {
    setError(null);
    if (!exam) { setError(t("locks.pickExam")); return; }
    if (picked.size === 0) { setError(t("locks.pickItems")); return; }
    const targets = flat.filter((f) => picked.has(key(f))).map(({ kind, id }) => ({ kind, id }));
    try {
      await create({ courseId, assessment: Number(exam), targets, min_score_pct: pct.trim() ? Number(pct) : null }).unwrap();
      setExam(""); setPct(""); setPicked(new Set());
    } catch (e) { setError(apiErrorMessage(e)); }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardTitle>{t("locks.title")}</CardTitle>
        <div className="flex flex-col gap-3 p-5">
          <Muted>{t("locks.intro")}</Muted>
          <Alert message={error} />
          {isLoading && <Muted>{t("courseBuilder.loading")}</Muted>}
          {!isLoading && rules.length === 0 && <Muted>{t("locks.none")}</Muted>}
          {rules.map((r) => <RuleRow key={r.id} rule={r} flat={flat} courseId={courseId} onError={setError} />)}
        </div>
      </Card>
      <Card>
        <CardTitle>{t("locks.add")}</CardTitle>
        <div className="flex flex-col gap-3 p-5" data-lock-form>
          {exams.length === 0 ? <Muted>{t("locks.noExams")}</Muted> : free.length === 0 ? <Muted>{t("locks.allUsed")}</Muted> : (
            <>
              <label className="flex flex-col gap-1 text-sm">{t("locks.exam")}
                <select className={INPUT} value={exam} onChange={(e) => setExam(e.target.value)} disabled={readOnly}>
                  <option value="">{t("locks.pickExam")}</option>
                  {free.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">{t("locks.minScore")}
                <input className={INPUT} type="number" min={1} max={100} dir="ltr" inputMode="numeric" value={pct} placeholder={t("locks.minScoreHint")}
                  onChange={(e) => setPct(e.target.value)} disabled={readOnly} />
              </label>
              <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
                <legend className="mb-1 text-sm">{t("locks.items")}</legend>
                <div className="max-h-64 overflow-auto rounded-lg border border-ui-line p-2">
                  {flat.filter((f) => String(f.id) !== exam || f.kind !== "assessment").map((f) => (
                    <label key={key(f)} className="flex items-center gap-2 py-1 text-sm" style={{ paddingInlineStart: f.depth * 16 }}>
                      <input type="checkbox" checked={picked.has(key(f))} disabled={readOnly}
                        onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(key(f)); else n.delete(key(f)); return n; })} />
                      <span dir="auto">{f.title}</span>
                      <Chip tone="neutral">{t(`locks.kind.${f.kind}`)}</Chip>
                    </label>
                  ))}
                </div>
              </fieldset>
              <WriteAction><Btn tone="primary" disabled={creating} onClick={onCreate}><Lock size={15} aria-hidden="true" /> {t("locks.create")}</Btn></WriteAction>
            </>
          )}
        </div>
      </Card>
    </div>
  );
}

function RuleRow({ rule, flat, courseId, onError }: { rule: LockRule; flat: Flat[]; courseId: number; onError: (m: string | null) => void }) {
  const [update] = useUpdateLockMutation();
  const [remove] = useDeleteLockMutation();
  const confirm = useConfirm();
  const readOnly = useReadOnly();
  const [open, setOpen] = useState(false);
  const toggle = async () => {
    onError(null);
    try { await update({ id: rule.id, is_active: !rule.is_active }).unwrap(); } catch (e) { onError(apiErrorMessage(e)); }
  };
  const del = async () => {
    const ok = await confirm({ title: t("locks.deleteTitle", { exam: rule.assessment_title }), message: t("locks.deleteBody"), confirmLabel: t("locks.delete"), tone: "danger" });
    if (!ok) return;
    try { await remove(rule.id).unwrap(); } catch (e) { onError(apiErrorMessage(e)); }
  };
  void flat; void courseId;
  return (
    <div className="rounded-xl border border-ui-line p-3" data-lock-rule={rule.id} data-active={rule.is_active}>
      <div className="flex flex-wrap items-center gap-2">
        <Lock size={15} aria-hidden="true" />
        <strong className="text-sm" dir="auto">{rule.assessment_title}</strong>
        <Chip tone={rule.is_active ? "good" : "neutral"}>{rule.is_active ? t("locks.on") : t("locks.off")}</Chip>
        <Chip tone="neutral">{rule.min_score_pct ? t("locks.needsScore", { pct: rule.min_score_pct }) : t("locks.needsSubmit")}</Chip>
        <span className="flex-1" />
        <WriteAction><Btn onClick={toggle} disabled={readOnly}>{rule.is_active ? t("locks.turnOff") : t("locks.turnOn")}</Btn></WriteAction>
        <Btn onClick={() => setOpen((v) => !v)} aria-expanded={open}>{t("locks.exceptions", { count: rule.active_overrides })}</Btn>
        <WriteAction><Btn size="icon" tone="danger" aria-label={t("locks.delete")} title={t("locks.delete")} onClick={del}><Trash2 size={14} /></Btn></WriteAction>
      </div>
      <ul className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
        {rule.targets.map((x) => <li key={`${x.kind}${x.id}`}><Chip tone="accent"><span dir="auto">{x.title}</span></Chip></li>)}
      </ul>
      {open && <Overrides rule={rule} courseId={courseId} onError={onError} />}
    </div>
  );
}

function Overrides({ rule, courseId, onError }: { rule: LockRule; courseId: number; onError: (m: string | null) => void }) {
  const { data: rows = [] } = useGetLockOverridesQuery(rule.id);
  const [add] = useAddLockOverrideMutation();
  const [revoke] = useRevokeLockOverrideMutation();
  const readOnly = useReadOnly();
  const [search, setSearch] = useState("");
  const { data: found } = useGetEnrollmentsQuery({ course: courseId, search: search || undefined, page: 1 });
  const [student, setStudent] = useState("");
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("");
  async function onAdd() {
    onError(null);
    if (!student || !reason.trim()) { onError(t("locks.needStudentReason")); return; }
    const expires_at = days.trim() ? new Date(Date.now() + Number(days) * 86400000).toISOString() : null;
    try {
      await add({ id: rule.id, user: Number(student), reason: reason.trim(), expires_at }).unwrap();
      setStudent(""); setReason(""); setDays("");
    } catch (e) { onError(apiErrorMessage(e)); }
  }
  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-ui-line pt-3" data-lock-overrides>
      <Muted>{t("locks.exceptionsHelp")}</Muted>
      <div className="flex flex-wrap gap-2">
        <input className={`${INPUT} min-w-40 flex-1`} placeholder={t("locks.searchStudent")} value={search} onChange={(e) => setSearch(e.target.value)} disabled={readOnly} aria-label={t("locks.searchStudent")} />
        <select className={`${INPUT} min-w-40 flex-1`} value={student} onChange={(e) => setStudent(e.target.value)} disabled={readOnly} aria-label={t("locks.student")}>
          <option value="">{t("locks.student")}</option>
          {(found?.results ?? []).map((e) => <option key={e.id} value={e.user}>{e.student_name || e.user_phone}</option>)}
        </select>
        <input className={`${INPUT} min-w-48 flex-[2]`} maxLength={300} placeholder={t("locks.reason")} value={reason} onChange={(e) => setReason(e.target.value)} disabled={readOnly} aria-label={t("locks.reason")} />
        <input className={`${INPUT} w-28`} type="number" min={1} dir="ltr" placeholder={t("locks.days")} value={days} onChange={(e) => setDays(e.target.value)} disabled={readOnly} aria-label={t("locks.days")} />
        <WriteAction><Btn tone="primary" onClick={onAdd} disabled={readOnly}>{t("locks.addException")}</Btn></WriteAction>
      </div>
      {rows.length === 0 ? <Muted>{t("locks.noExceptions")}</Muted> : (
        <ul className="m-0 flex list-none flex-col divide-y divide-ui-line p-0">
          {rows.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <strong dir="auto">{o.student}</strong>
              <span className="flex-1 text-ui-ink-muted" dir="auto">{o.reason}</span>
              <span className="text-xs text-ui-ink-muted">{o.created_by ?? "—"} · {formatDate(o.created_at)}{o.expires_at ? ` → ${formatDate(o.expires_at)}` : ""}</span>
              <Chip tone={o.active ? "good" : "neutral"}>{o.revoked_at ? t("locks.revoked") : o.active ? t("locks.active") : t("locks.expired")}</Chip>
              {o.active && <WriteAction><Btn onClick={() => revoke({ id: rule.id, overrideId: o.id })}>{t("locks.revoke")}</Btn></WriteAction>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
