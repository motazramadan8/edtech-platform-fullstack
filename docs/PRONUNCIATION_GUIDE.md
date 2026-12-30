# Correct pronunciation and rhythm (flag `pronunciation_reference`)

On a Speaking question a teacher may show how the sentence is read well: a recording, marks between the words (short
pause, long pause, link, end) and notes on single words (how it sounds, IPA, the stressed syllable). All optional.

**State:** the teacher's page, and what the student sees before recording and with the result (new student design only;
`speaking/guide.py`: the exam sends `speaking.guide` with the question, a marked recording sends `guide`). The judged pauses
are below.

## Rhythm and pauses on the result

A marked recording, and the student's own exam result, send `pauses: {words, marks: [{after, mark, ok}]}`: the teacher's
marks, each kept (`ok: true`), not (`false`) or not judged (`null`). Parents and staff do not get it.

- Built on the AI service's DRAFT contract (`rhythm_version: 1`); all that depends on it is in `speaking/pauses.py`.
  Only `pause_ms` is used. A pause is expected at a short or long pause and at an end mark (200 ms or more counts; the
  two pause marks share the limit); two linked words must have less than 400 ms between them. A pause where the
  teacher put no mark is not reported.
- Needs the flag AND `SPEAKING_SHOW_PAUSES` (default: on only with `DEBUG`). The service's limits are a first guess and
  must be confirmed with real recordings before a student is told of a mistake: set it on a server only after that.
- The pauses are kept with the words they were measured between (`result.pauses`), whether the flag is on or not. When
  the question's text or the marks no longer fit those words, nothing is shown.
- Not built: "count pauses as part of fluency" (the service changes no score), and a teacher's view of the pauses
  (no board).

- `speaking.PronunciationGuide`, one per question; the recording lies in private storage (`speaking/references/`) and is
  reached through a signed, short-lived link. Removing or replacing it keeps the old file.
- `speaking/rhythm.py`: how words are numbered and what may be saved. The same rules and codes as the AI service's
  `docs/PRONUNCIATION.md` (a proposal under review): change both or neither.
- `GET`/`PUT /api/dashboard/speaking/questions/<id>/guide/` and `POST`/`DELETE .../guide/audio/` (WAV PCM16, 16 kHz, mono,
  up to 30 s and 2 MiB; the browser converts other files). Editing needs `courses.change_question` and the question's
  own rule (its author, or who may manage all content).
- `POST`/`DELETE .../guide/word/`: the teacher saying ONE word of the text (up to 5 s). Kept by word, not by place
  (`rhythm.word_key`: `Two,` and `two` are one), so it outlives an edit of the sentence, and is sent only while its word is in the text.
- When the question's text changes, `stale` / `audio_stale` say that the marks / the recording belong to the old text:
  they are not to be shown to students until the teacher does them again.
- `show_when`: `BEFORE` (before recording and in the result), `RESULT`, or `WITH_DETAILS` (with the result, once
  the exam is handed in).
- A ready-made AI voice is not part of this (owner, 27 Dec 2026).
