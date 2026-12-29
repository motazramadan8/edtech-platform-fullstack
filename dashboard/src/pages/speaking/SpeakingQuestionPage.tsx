/**
 * A Speaking question on a page of its own (board 66): the question's form, and beside it the correct pronunciation.
 * Opened from the question bank while the flag pronunciation_reference and the feature ai_speaking are on; without them
 * the address leads back to the bank, whose side panel edits the question as before.
 */
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { StaffSurface } from "@/components/StaffSurface";
import { Alert, Btn, Card, Muted, StaffTopBar } from "@/components/kit/ui";
import { FOCUS } from "@/components/kit/styles";
import { WriteAction } from "@/components/WriteAction";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { useGetQuestionQuery } from "@/services/libraryApi";
import {
  useDeleteGuideAudioMutation, useDeleteGuideWordMutation, useGetPronunciationGuideQuery, useSavePronunciationGuideMutation, useUploadGuideAudioMutation,
  useUploadGuideWordMutation,
  type GuideShowWhen, type PronunciationGuide,
} from "@/services/speakingApi";
import { GuideCard, type AudioDraft, type WordAudioDraft } from "@/pages/speaking/guide/GuideCard";
import { EMPTY_GUIDE, fromRhythm, moveWith, splitWords, toRhythm, wordKey, type GuideDraft } from "@/pages/speaking/guide/rhythm";
import { usePronunciationGuide } from "@/pages/speaking/usePronunciationGuide";
import type { BankQuestion } from "@/types/library";
import { QuestionForm, type QuestionFormHandle } from "@/pages/questions/v2/QuestionForm";

export function SpeakingQuestionPage() {
  const param = useParams().questionId ?? "new";
  const id = param === "new" ? null : Number(param);
  const on = usePronunciationGuide();
  const v2 = useStaffUiVersion() === "v2";
  const allowed = on && v2 && (id === null || Number.isInteger(id));
  const question = useGetQuestionQuery(id ?? 0, { skip: !allowed || id === null });
  // the marks are edited from what the server holds now, not from an older copy in this tab
  const guide = useGetPronunciationGuideQuery(id ?? 0, { skip: !allowed || id === null, refetchOnMountOrArgChange: true });
  if (!allowed) return <Navigate to="/question-bank" replace />;
  if (id !== null && (question.isError || guide.isError)) return <StaffSurface className="flex-1 p-7"><Alert message={t("pronunciation.loadFailed")} /></StaffSurface>;
  if (id !== null && (!question.data || !guide.data || (guide.isFetching && !guide.isSuccess))) return <StaffSurface className="flex-1 p-7"><Muted>{t("questionBankV2.loading")}</Muted></StaffSurface>;
  return <Editor key={param} question={question.data ?? null} guide={guide.data ?? null} />;
}

function Editor({ question, guide }: { question: BankQuestion | null; guide: PronunciationGuide | null }) {
  const navigate = useNavigate();
  const form = useRef<QuestionFormHandle>(null);
  const [text, setText] = useState(question?.speaking?.reference_text ?? "");
  const words = splitWords(text);
  const [draft, setDraft] = useState<GuideDraft>(() => (guide ? fromRhythm(guide.rhythm, words.length) : EMPTY_GUIDE));
  const [showWhen, setShowWhen] = useState<GuideShowWhen>(guide?.show_when ?? "BEFORE");
  const saved: AudioDraft = guide?.audio_url ? { kind: "saved", url: guide.audio_url, seconds: guide.audio_seconds } : null;
  const [audio, setAudio] = useState<AudioDraft>(saved);
  const [wordAudio, setWordAudio] = useState<WordAudioDraft>(() => Object.fromEntries(
    Object.entries(guide?.word_audio ?? {}).map(([k, a]) => [k, { kind: "saved" as const, url: a.url, seconds: a.seconds }])));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveGuide] = useSavePronunciationGuideMutation();
  const [uploadAudio] = useUploadGuideAudioMutation();
  const [deleteAudio] = useDeleteGuideAudioMutation();
  const [uploadWord] = useUploadGuideWordMutation();
  const [deleteWord] = useDeleteGuideWordMutation();
  const newUrl = audio?.kind === "new" ? audio.url : null;
  useEffect(() => () => { if (newUrl) URL.revokeObjectURL(newUrl); }, [newUrl]);

  function onText(next: string) {
    setDraft((d) => moveWith(d, splitWords(text), splitWords(next)));
    setText(next);
  }

  /** After the question itself: its marks, then its recording. A failure is shown and Save tries again. */
  async function saveRest(q: BankQuestion) {
    const rhythm = toRhythm(draft);
    const anything = rhythm.marks.length > 0 || rhythm.notes.length > 0 || rhythm.count_in_fluency || showWhen !== "BEFORE" || !!audio;
    if (guide || anything) await saveGuide({ id: q.id, rhythm, show_when: showWhen }).unwrap();
    if (audio?.kind === "new") await uploadAudio({ id: q.id, audio: audio.blob }).unwrap();
    else if (!audio && saved) await deleteAudio(q.id).unwrap();
    const inText = new Set(words.map(wordKey));
    for (const [word, a] of Object.entries(wordAudio)) {
      if (a?.kind === "new" && inText.has(word)) await uploadWord({ id: q.id, word, audio: a.blob }).unwrap();
      else if (!a && guide?.word_audio[word]) await deleteWord({ id: q.id, word }).unwrap();
    }
  }

  async function submit() {
    setBusy(true);
    try { await form.current?.submit(); } finally { setBusy(false); }
  }

  const back = (
    <Link to="/question-bank" aria-label={t("pronunciation.back")} title={t("pronunciation.back")}
      className={cn("grid size-10 shrink-0 place-items-center rounded-[10px] border border-ui-line-strong text-ui-ink-soft hover:bg-ui-sunken", FOCUS)}>
      <ArrowRight size={16} aria-hidden="true" className="ltr:rotate-180" />
    </Link>
  );
  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" data-screen="speaking-question-v2" className="flex flex-1 flex-col">
        <StaffTopBar back={back} eyebrow={`${t("questionBank.questionBank")} / ${question ? t("questionBankV2.editQuestion") : t("questionBank.newQuestion")}`}
          title={t(question ? "pronunciation.editTitle" : "pronunciation.newTitle")}
          actions={<>
            <Btn onClick={() => navigate("/question-bank")}>{t("questionBankV2.cancel")}</Btn>
            <WriteAction><Btn tone="primary" disabled={busy} onClick={() => void submit()}>{busy ? t("questionBankV2.saving") : t("pronunciation.saveQuestion")}</Btn></WriteAction>
          </>} />
        <div className="grid items-start gap-4 p-6 xl:grid-cols-[340px_minmax(0,1fr)]">
          <Card className="flex flex-col gap-3.5 p-[22px]">
            <h2 className="m-0 text-base font-bold text-ui-ink">{t("questionBank.question")}</h2>
            <QuestionForm ref={form} question={question} speakingOnly onReferenceText={onText} afterSave={saveRest} onClose={() => navigate("/question-bank")} />
          </Card>
          <GuideCard words={words} draft={draft} onDraft={(d) => { setTouched(true); setDraft(d); }} audio={audio} onAudio={setAudio}
            wordAudio={wordAudio} onWordAudio={(key, a) => setWordAudio((all) => ({ ...all, [key]: a }))}
            showWhen={showWhen} onShowWhen={setShowWhen} stale={!!guide?.stale && !touched} audioStale={!!guide?.audio_url && (guide.audio_stale || text !== (question?.speaking?.reference_text ?? ""))} />
        </div>
      </div>
    </StaffSurface>
  );
}
