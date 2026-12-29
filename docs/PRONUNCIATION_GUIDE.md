# Correct pronunciation and rhythm (flag `pronunciation_reference`)

On a Speaking question a teacher may show how the sentence is read well: a recording, marks between the words (short
pause, long pause, link, end) and notes on single words (how it sounds, IPA, the stressed syllable). All optional.

**State:** the teacher's page, and what the student sees before recording and with the result (new student design only;
`speaking/guide.py`: the exam sends `speaking.guide` with the question, a marked recording sends `guide`). The judged pauses
follow with the AI service's contract.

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
