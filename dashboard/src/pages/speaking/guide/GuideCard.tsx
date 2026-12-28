/**
 * "Correct pronunciation and rhythm" beside a Speaking question (board 66; flag pronunciation_reference): the teacher's
 * model audio, marks between words, word notes, when students see them, and whether pauses count in fluency. It only
 * edits: SpeakingQuestionPage saves it together with the question. The board's third audio choice, a ready-made AI
 * voice, is left out (owner, 27 Dec 2026).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Mic, Pause, Play, Square, Trash2, Upload, Volume2 } from "lucide-react";
import { Alert, Btn, Card, Chip, Field, Input, Muted } from "@/components/kit/ui";
import { FOCUS } from "@/components/kit/styles";
import { WriteAction } from "@/components/WriteAction";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { GuideMark, GuideShowWhen } from "@/services/speakingApi";
import { EMPTY_NOTE, MARKS, MARK_SIGN, splitFits, syllables, wordKey, type GuideDraft, type NoteDraft } from "./rhythm";
import { useRecorder } from "./useRecorder";
import { EncodeError, MAX_SECONDS, WORD_MAX_SECONDS, toWav } from "./wav";

/** Single words the teacher said, by wordKey; null = to be removed on Save. */
export type WordAudioDraft = Record<string, AudioDraft>;
/** The recording as the page will save it: what the server has, a new file, or none. */
export type AudioDraft = { kind: "saved"; url: string; seconds: number | null } | { kind: "new"; blob: Blob; url: string; seconds: number } | null;

const SIGN: Record<GuideMark, string> = {
  short_pause: "bg-ui-tint-primary text-ui-primary-ink", long_pause: "bg-ui-tint-primary text-ui-primary-ink",
  end: "bg-ui-sunken text-ui-ink", link: "bg-ui-good-bg text-ui-good",
};
const SHOW: GuideShowWhen[] = ["BEFORE", "RESULT", "WITH_DETAILS"];
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** Bars stand for the recording (a fixed shape, no audio analysis), filled as it plays. */
const BARS = Array.from({ length: 64 }, (_, i) => 6 + Math.round(18 * Math.abs(Math.sin(i * 0.7) * Math.cos(i * 0.23)) + 12 * Math.abs(Math.sin(i * 1.9))));

function Step({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-ui-tint-primary text-xs font-bold text-ui-primary-ink">{n}</span>
      <div className="flex flex-col gap-0.5">
        <h3 className="m-0 text-[15.5px] font-bold text-ui-ink">{title}</h3>
        {hint && <p className="m-0 text-sm leading-relaxed text-ui-ink-muted">{hint}</p>}
      </div>
    </div>
  );
}

function ModelPlayer({ url, seconds }: { url: string; seconds: number | null }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [rate, setRate] = useState(1);
  const length = seconds ?? 0;
  return (
    <div data-model-player className="flex flex-wrap items-center gap-3.5 rounded-[14px] border border-ui-line-strong px-3.5 py-3">
      <audio ref={audio} src={url} preload="metadata" onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setNow(0); }} />
      <button type="button" aria-label={playing ? t("aiSpeaking.pause") : t("aiSpeaking.play")}
        onClick={() => { const a = audio.current; if (a) { a.playbackRate = rate; if (a.paused) void a.play().catch(() => setPlaying(false)); else a.pause(); } }}
        className={cn("grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-ui-primary text-ui-on-primary hover:opacity-90", FOCUS)}>
        {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" className="fill-current" />}
      </button>
      <div dir="ltr" aria-hidden="true" className="flex h-10 min-w-0 flex-1 basis-40 items-center gap-[3px] overflow-hidden">
        {BARS.map((h, i) => <span key={i} style={{ height: h }} className={cn("w-[3px] shrink-0 rounded-sm", length && i / BARS.length < now / length ? "bg-ui-primary" : "bg-ui-line-strong")} />)}
      </div>
      <bdi dir="ltr" className="text-[13px] font-medium tabular-nums text-ui-ink-soft">{clock(now)} / {clock(length)}</bdi>
      <span dir="ltr" role="group" aria-label={t("pronunciation.speed")} className="inline-flex gap-1.5">
        {[0.75, 1].map((r) => (
          <button key={r} type="button" aria-pressed={rate === r} onClick={() => { setRate(r); if (audio.current) audio.current.playbackRate = r; }}
            className={cn("h-8 cursor-pointer rounded-lg border px-2.5 text-[13px] font-semibold", FOCUS,
              rate === r ? "border-ui-primary-ink bg-ui-tint-primary text-ui-primary-ink" : "border-ui-line-strong bg-ui-card text-ui-ink-soft")}>{r}x</button>
        ))}
      </span>
    </div>
  );
}

function AudioStep({ audio, stale, onAudio }: { audio: AudioDraft; stale: boolean; onAudio: (a: AudioDraft) => void }) {
  const [way, setWay] = useState<"record" | "upload">("record");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const recorder = useRecorder(MAX_SECONDS);
  const file = useRef<HTMLInputElement>(null);
  const { blob, reset } = recorder;

  async function take(source: Blob) {
    setBusy(true); setError(null);
    try {
      const wav = await toWav(source);
      onAudio({ kind: "new", blob: wav.blob, seconds: wav.seconds, url: URL.createObjectURL(wav.blob) });
    } catch (e) {
      setError(t(e instanceof EncodeError && e.message === "too long" ? "pronunciation.tooLong" : "pronunciation.badFile", { max: MAX_SECONDS }));
    } finally { setBusy(false); }
  }
  const taken = useRef<Blob | null>(null);
  useEffect(() => {
    if (!blob || taken.current === blob) return;
    taken.current = blob;
    void take(blob).then(reset);
  });

  const recording = recorder.state === "recording";
  const problem = recorder.state === "unsupported" ? "noRecorder" : recorder.state === "denied" ? "micDenied" : recorder.state === "error" ? "micError" : null;
  return (
    <section className="flex flex-col gap-3" data-guide-audio>
      <Step n={1} title={t("pronunciation.audioTitle")} hint={t("pronunciation.audioHint")} />
      <div role="group" aria-label={t("pronunciation.audioTitle")} className="inline-flex flex-wrap gap-1 self-start rounded-xl bg-ui-sunken p-1">
        {(["record", "upload"] as const).map((w) => (
          <button key={w} type="button" aria-pressed={way === w} onClick={() => setWay(w)}
            className={cn("h-[38px] cursor-pointer rounded-[9px] border-0 px-4 text-[14.5px]", FOCUS,
              way === w ? "bg-ui-card font-bold text-ui-ink" : "bg-transparent font-medium text-ui-ink-soft")}>{t(`pronunciation.way.${w}`)}</button>
        ))}
      </div>
      <Alert message={error} />
      {stale && audio?.kind === "saved" && <p role="note" className="m-0 rounded-xl bg-ui-warn-bg px-3 py-2 text-[13px] text-ui-warn">{t("pronunciation.audioStale")}</p>}
      {audio && !recording && <ModelPlayer key={audio.url} url={audio.url} seconds={audio.seconds} />}
      <div className="flex flex-wrap items-center gap-2.5">
        {way === "record" ? (problem ? <Muted>{t(`pronunciation.${problem}`)}</Muted> : (
          <WriteAction><Btn size="sm" disabled={busy} onClick={() => recording ? recorder.stop() : void recorder.start()}>
            {recording ? <Square size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
            {recording ? <>{t("pronunciation.stop")} <bdi dir="ltr" className="tabular-nums">{clock(recorder.seconds)} / {clock(MAX_SECONDS)}</bdi></> : t(audio ? "pronunciation.recordAgain" : "pronunciation.record")}
          </Btn></WriteAction>
        )) : (
          <>
            <input ref={file} type="file" accept="audio/*" hidden aria-label={t("pronunciation.way.upload")}
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void take(f); }} />
            <WriteAction><Btn size="sm" disabled={busy} onClick={() => file.current?.click()}><Upload size={14} aria-hidden="true" /> {t("pronunciation.chooseFile")}</Btn></WriteAction>
          </>
        )}
        {audio && !recording && <WriteAction><Btn size="sm" tone="danger" onClick={() => onAudio(null)}><Trash2 size={14} aria-hidden="true" /> {t("pronunciation.deleteAudio")}</Btn></WriteAction>}
        {busy && <Muted>{t("pronunciation.preparing")}</Muted>}
      </div>
    </section>
  );
}

function Sign({ mark, small }: { mark: GuideMark; small?: boolean }) {
  return <span aria-hidden="true" className={cn("inline-flex min-w-[19px] items-center justify-center rounded-[7px] px-1 font-bold leading-none", small ? "h-[22px] text-sm" : "h-7 text-base", SIGN[mark])}>{MARK_SIGN[mark]}</span>;
}

/** The place after a word: shows its mark, or an empty "+" slot; opens the choice of marks. */
function Gap({ word, last, mark, open, onOpen, onMark }: {
  word: string; last: boolean; mark?: GuideMark; open: boolean; onOpen: (open: boolean) => void; onMark: (m: GuideMark | null) => void;
}) {
  const choices = last ? (["end"] as GuideMark[]) : MARKS;
  return (
    <span className={cn("relative inline-flex", mark ? "mx-[3px]" : "-mx-1")}>
      <WriteAction><button type="button" data-gap aria-expanded={open} onClick={() => onOpen(!open)}
        aria-label={mark ? t("pronunciation.markAfter", { word, mark: t(`pronunciation.mark.${mark}`) }) : t("pronunciation.addMark", { word })}
        className={cn("inline-flex cursor-pointer items-center justify-center border-0 bg-transparent p-0", FOCUS, "rounded-[7px]")}>
        {mark ? <Sign mark={mark} /> : (
          <span aria-hidden="true" className={cn("grid h-7 place-items-center rounded-[7px] border-[1.5px] border-dashed text-[17px] leading-none",
            open ? "w-7 border-ui-primary-ink text-ui-primary-ink" : "w-4 border-transparent text-transparent hover:w-7 hover:border-ui-ink-muted hover:text-ui-ink-muted focus:w-7")}>+</span>
        )}
      </button></WriteAction>
      {open && (
        <span role="group" aria-label={t("pronunciation.chooseMark")} dir="auto"
          className="absolute start-0 top-full z-10 mt-1 flex w-max flex-col gap-1 rounded-xl border border-ui-line-strong bg-ui-card p-1.5 text-sm font-medium leading-normal shadow-ui">
          {choices.map((m) => (
            <button key={m} type="button" aria-pressed={mark === m} onClick={() => onMark(m)}
              className={cn("flex cursor-pointer items-center gap-2 rounded-lg border-0 px-2.5 py-1.5 text-start text-sm text-ui-ink", FOCUS, mark === m ? "bg-ui-tint-primary" : "bg-transparent hover:bg-ui-sunken")}>
              <Sign mark={m} small /> {t(`pronunciation.mark.${m}`)}
            </button>
          ))}
          {mark && <button type="button" onClick={() => onMark(null)} className={cn("cursor-pointer rounded-lg border-0 bg-transparent px-2.5 py-1.5 text-start text-sm text-ui-bad hover:bg-ui-sunken", FOCUS)}>{t("pronunciation.removeMark")}</button>}
        </span>
      )}
    </span>
  );
}

function Word({ word, note, heard, selected, onSelect }: { word: string; note?: NoteDraft; heard: boolean; selected: boolean; onSelect: () => void }) {
  const parts = note && splitFits(note.split, word) ? syllables(note.split) : [];
  // the stressed syllable is underlined inside the word as it is written (its punctuation included)
  const from = parts.slice(0, note?.stress ?? 0).join("").length;
  const stressed = parts[note?.stress ?? 0];
  const start = stressed ? word.toLowerCase().indexOf(parts.join("").toLowerCase()) + from : -1;
  return (
    <WriteAction><button type="button" data-word aria-pressed={selected} aria-label={t("pronunciation.editWord", { word })} onClick={onSelect}
      className={cn("inline-block cursor-pointer rounded-lg border-2 px-[5px] font-medium text-ui-ink [font-size:inherit] [line-height:inherit]", FOCUS,
        selected ? "border-ui-primary-ink bg-ui-card" : "border-transparent bg-transparent hover:bg-ui-card")}>
      <span className={cn((note || heard) && "border-b-2 border-dotted border-ui-ink-muted")}>
        {start >= 0 && stressed ? <>{word.slice(0, start)}<span className="underline decoration-ui-warn decoration-[3px] underline-offset-[6px]">{word.slice(start, start + stressed.length)}</span>{word.slice(start + stressed.length)}</> : word}
      </span>
    </button></WriteAction>
  );
}

/** The teacher says one word: record, hear, record again, delete. Kept with the page's other changes until Save. */
function WordAudio({ word, audio, onAudio }: { word: string; audio: AudioDraft; onAudio: (a: AudioDraft) => void }) {
  const recorder = useRecorder(WORD_MAX_SECONDS);
  const player = useRef<HTMLAudioElement>(null);
  const [failed, setFailed] = useState(false);
  const { blob, reset } = recorder;
  const taken = useRef<Blob | null>(null);
  useEffect(() => {
    if (!blob || taken.current === blob) return;
    taken.current = blob;
    void toWav(blob, WORD_MAX_SECONDS).then((wav) => { setFailed(false); onAudio({ kind: "new", blob: wav.blob, seconds: wav.seconds, url: URL.createObjectURL(wav.blob) }); }, () => setFailed(true)).then(reset);
  });
  const recording = recorder.state === "recording";
  const problem = recorder.state === "unsupported" ? "noRecorder" : recorder.state === "denied" ? "micDenied" : recorder.state === "error" ? "micError" : null;
  return (
    <div data-word-audio className="flex flex-wrap items-center gap-2">
      {audio && <audio ref={player} src={audio.url} preload="none" className="hidden" />}
      {audio && !recording && <Btn size="sm" onClick={() => { const a = player.current; if (a) { a.currentTime = 0; void a.play().catch(() => setFailed(true)); } }}><Play size={13} aria-hidden="true" /> {t("pronunciation.hearWord")}</Btn>}
      {problem ? <Muted>{t(problem === "noRecorder" ? "pronunciation.noWordRecorder" : `pronunciation.${problem}`)}</Muted> : (
        <WriteAction><Btn size="sm" onClick={() => recording ? recorder.stop() : void recorder.start()} aria-label={recording ? undefined : t("pronunciation.recordWord", { word })}>
          {recording ? <Square size={13} aria-hidden="true" /> : <Mic size={13} aria-hidden="true" />} {t(recording ? "pronunciation.stop" : audio ? "pronunciation.recordAgain" : "pronunciation.sayWord")}
        </Btn></WriteAction>
      )}
      {audio && !recording && <WriteAction><Btn size="icon" tone="danger" aria-label={t("pronunciation.deleteWord", { word })} onClick={() => onAudio(null)}><Trash2 size={13} aria-hidden="true" /></Btn></WriteAction>}
      {failed && <span role="alert" className="text-[13px] text-ui-bad">{t("pronunciation.wordFailed")}</span>}
    </div>
  );
}

function NoteEditor({ word, note, audio, onAudio, onSave, onClose }: { word: string; note?: NoteDraft; audio: AudioDraft; onAudio: (a: AudioDraft) => void; onSave: (n: NoteDraft | null) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(note ?? EMPTY_NOTE);
  const parts = syllables(draft.split);
  const fits = splitFits(draft.split, word);
  const empty = !draft.hint.trim() && !draft.ipa.trim() && !parts.length;
  const ltr = "font-medium";
  return (
    <div data-note-editor className="flex w-full max-w-[540px] flex-col gap-3 rounded-2xl border border-ui-line-strong bg-ui-card p-4 shadow-ui">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="m-0 text-[15px] font-bold text-ui-ink">{t("pronunciation.wordTitle")} <bdi dir="ltr">{word}</bdi></h4>
        <WordAudio word={word} audio={audio} onAudio={onAudio} />
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        <Field label={t("pronunciation.hint")} hint={t("pronunciation.hintHelp")}>
          <Input dir="ltr" maxLength={40} value={draft.hint} placeholder="TAY-bul" className={ltr} onChange={(e) => setDraft({ ...draft, hint: e.target.value })} />
        </Field>
        <Field label={t("pronunciation.ipa")} hint={t("pronunciation.ipaHelp")}>
          <Input dir="ltr" maxLength={60} value={draft.ipa} placeholder="ˈteɪ.bəl" className={ltr} onChange={(e) => setDraft({ ...draft, ipa: e.target.value })} />
        </Field>
      </div>
      <Field label={t("pronunciation.split")} hint={t("pronunciation.splitHelp")} error={fits ? null : t("pronunciation.splitWrong", { word })}>
        <Input dir="ltr" value={draft.split} placeholder="ta-ble" className={ltr} onChange={(e) => setDraft({ ...draft, split: e.target.value })} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        {fits && parts.length > 0 && (
          <>
            <span className="text-sm font-semibold text-ui-ink">{t("pronunciation.stressed")}</span>
            <span dir="ltr" role="group" aria-label={t("pronunciation.stressed")} className="inline-flex gap-1 rounded-[10px] bg-ui-sunken p-1">
              {parts.map((p, i) => (
                <button key={i} type="button" aria-pressed={draft.stress === i} onClick={() => setDraft({ ...draft, stress: i })}
                  className={cn("cursor-pointer rounded-lg border-0 px-4 py-1.5 text-sm", FOCUS, draft.stress === i ? "bg-ui-warn-bg font-bold text-ui-warn" : "bg-transparent text-ui-ink-soft")}>{p}</button>
              ))}
            </span>
          </>
        )}
        <span className="ms-auto flex flex-wrap gap-2">
          <Btn size="sm" onClick={onClose}>{t("questionBankV2.cancel")}</Btn>
          {note && <WriteAction><Btn size="sm" tone="danger" onClick={() => onSave(null)}>{t("pronunciation.removeNote")}</Btn></WriteAction>}
          <WriteAction><Btn size="sm" tone="primary" disabled={!fits || empty} onClick={() => onSave({ ...draft, stress: Math.min(draft.stress, Math.max(0, parts.length - 1)) })}>{t("pronunciation.saveWord")}</Btn></WriteAction>
        </span>
      </div>
    </div>
  );
}

function RhythmStep({ words, draft, stale, onDraft, wordAudio, onWordAudio }: {
  words: string[]; draft: GuideDraft; stale: boolean; onDraft: (d: GuideDraft) => void;
  wordAudio: WordAudioDraft; onWordAudio: (key: string, a: AudioDraft) => void;
}) {
  const [gap, setGap] = useState<number | null>(null);
  const [word, setWord] = useState<number | null>(null);
  const setMark = (i: number, m: GuideMark | null) => {
    const marks = { ...draft.marks };
    if (m) marks[i] = m; else delete marks[i];
    onDraft({ ...draft, marks }); setGap(null);
  };
  const setNote = (i: number, n: NoteDraft | null) => {
    const notes = { ...draft.notes };
    if (n) notes[i] = n; else delete notes[i];
    onDraft({ ...draft, notes }); setWord(null);
  };
  const legend = (sign: ReactNode, label: string) => (
    <li key={label} className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-[10px] border border-ui-line-strong bg-ui-card px-3 text-sm text-ui-ink-soft">{sign}{label}</li>
  );
  return (
    <section className="flex flex-col gap-3" data-guide-rhythm>
      <Step n={2} title={t("pronunciation.rhythmTitle")} hint={t("pronunciation.rhythmHint")} />
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {MARKS.map((m) => legend(<Sign mark={m} small />, t(`pronunciation.mark.${m}`)))}
        {legend(<span aria-hidden="true" className="inline-flex h-[22px] min-w-[17px] items-center justify-center rounded-[7px] bg-ui-warn-bg px-1 text-sm font-bold leading-none text-ui-warn">ˈ</span>, t("pronunciation.stressLegend"))}
      </ul>
      {stale && <p role="note" className="m-0 rounded-xl bg-ui-warn-bg px-3 py-2 text-[13px] text-ui-warn">{t("pronunciation.marksStale")}</p>}
      <div className="flex flex-col gap-3.5 rounded-[14px] border border-ui-line-strong bg-ui-sunken px-4 py-5">
        {!words.length ? <Muted>{t("pronunciation.noText")}</Muted> : (
          <div dir="ltr" className="flex flex-wrap items-center text-[22px] leading-[1.9] text-ui-ink">
            {words.map((w, i) => (
              <span key={i} className="inline-flex items-center">
                <Word word={w} note={draft.notes[i]} heard={!!wordAudio[wordKey(w)]} selected={word === i} onSelect={() => { setGap(null); setWord(word === i ? null : i); }} />
                <Gap word={w} last={i === words.length - 1} mark={draft.marks[i]} open={gap === i} onOpen={(o) => { setWord(null); setGap(o ? i : null); }} onMark={(m) => setMark(i, m)} />
              </span>
            ))}
          </div>
        )}
        {word !== null && words[word] && <NoteEditor key={`${word}-${words[word]}`} word={words[word]} note={draft.notes[word]}
          audio={wordAudio[wordKey(words[word])] ?? null} onAudio={(a) => onWordAudio(wordKey(words[word]), a)} onSave={(n) => setNote(word, n)} onClose={() => setWord(null)} />}
      </div>
    </section>
  );
}

export function GuideCard({ words, draft, onDraft, audio, onAudio, wordAudio, onWordAudio, showWhen, onShowWhen, stale, audioStale }: {
  words: string[]; draft: GuideDraft; onDraft: (d: GuideDraft) => void;
  audio: AudioDraft; onAudio: (a: AudioDraft) => void;
  wordAudio: WordAudioDraft; onWordAudio: (key: string, a: AudioDraft) => void;
  showWhen: GuideShowWhen; onShowWhen: (w: GuideShowWhen) => void;
  stale: boolean; audioStale: boolean;
}) {
  return (
    <Card className="flex flex-col gap-[18px] p-[22px]">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2.5">
          <Volume2 size={18} aria-hidden="true" className="text-ui-primary-ink" />
          <h2 className="m-0 text-base font-bold text-ui-ink">{t("pronunciation.title")}</h2>
          <span className="ms-auto"><Chip tone="warn">{t("pronunciation.new")}</Chip></span>
        </div>
        <p className="m-0 text-sm leading-relaxed text-ui-ink-muted">{t("pronunciation.subtitle")}</p>
      </div>
      <AudioStep audio={audio} stale={audioStale} onAudio={onAudio} />
      <hr className="m-0 w-full border-0 border-t border-ui-line" />
      <RhythmStep words={words} draft={draft} stale={stale} onDraft={onDraft} wordAudio={wordAudio} onWordAudio={onWordAudio} />
      <hr className="m-0 w-full border-0 border-t border-ui-line" />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className="flex flex-col gap-2.5">
          <Step n={3} title={t("pronunciation.showTitle")} />
          <div role="radiogroup" aria-label={t("pronunciation.showTitle")} className="flex flex-col gap-2.5">
            {SHOW.map((w) => (
              <label key={w} className={cn("flex min-h-[46px] cursor-pointer items-center gap-2.5 rounded-[10px] border px-3 py-2 text-[14.5px] text-ui-ink",
                showWhen === w ? "border-ui-primary-ink bg-ui-tint-primary" : "border-ui-line-strong")}>
                <input type="radio" name="guide-show" checked={showWhen === w} onChange={() => onShowWhen(w)} className="size-5 shrink-0 accent-ui-primary" />
                {t(`pronunciation.show.${w}`)}
              </label>
            ))}
          </div>
        </section>
        <section className="flex flex-col gap-2.5">
          <Step n={4} title={t("pronunciation.scoringTitle")} />
          <label className="flex cursor-pointer items-start gap-3 rounded-[10px] border border-ui-line-strong p-3">
            <input type="checkbox" role="switch" checked={draft.countInFluency} onChange={(e) => onDraft({ ...draft, countInFluency: e.target.checked })}
              className={cn("m-0 flex h-6 w-11 shrink-0 cursor-pointer appearance-none items-center rounded-full bg-ui-line-strong p-0.5 checked:justify-end checked:bg-ui-good before:size-5 before:rounded-full before:bg-ui-card before:content-['']", FOCUS)} />
            <span className="flex flex-col gap-1">
              <span className="text-[14.5px] font-semibold text-ui-ink">{t("pronunciation.countPauses")}</span>
              <span className="text-sm leading-relaxed text-ui-ink-muted">{t("pronunciation.countPausesHint")}</span>
            </span>
          </label>
          <p className="m-0 text-sm leading-relaxed text-ui-ink-muted">{t("pronunciation.noAudioNote")}</p>
        </section>
      </div>
    </Card>
  );
}
