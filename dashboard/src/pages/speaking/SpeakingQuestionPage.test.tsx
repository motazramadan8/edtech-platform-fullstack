import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "@/i18n";

const api = vi.hoisted(() => ({ on: true, question: null as unknown, guide: null as unknown,
  save: vi.fn(), saveGuide: vi.fn(), upload: vi.fn(), remove: vi.fn(),
  uploadWord: vi.fn(), removeWord: vi.fn(), blob: null as Blob | null }));
const mutation = vi.hoisted(() => (fn: (a: unknown) => unknown) => () => [(a: unknown) => ({ unwrap: async () => fn(a) }), { isLoading: false }]);
vi.mock("@/lib/flags", async (o) => ({ ...(await o<object>()), useFlag: () => api.on }));
vi.mock("@/pages/speaking/useSpeakingEnabled", () => ({ useSpeakingEnabled: () => true }));
vi.mock("@/lib/uiVersion", async (o) => ({ ...(await o<object>()), useStaffUiVersion: () => "v2", useStaffTheme: () => ({ theme: "light", toggle: () => {} }) }));
vi.mock("@/lib/suspension", async (o) => ({ ...(await o<object>()), useReadOnly: () => false }));
vi.mock("@/services/libraryApi", async (o) => ({ ...(await o<object>()), useListTopicsQuery: () => ({ data: [] }), useCreateTopicMutation: mutation(() => ({})),
  useSaveQuestionMutation: mutation(api.save), useGetQuestionQuery: () => ({ data: api.question }) }));
vi.mock("@/services/speakingApi", async (o) => ({ ...(await o<object>()), useGetSpeakingEstimateQuery: () => ({}), useGetSpeakingSettingsQuery: () => ({}), useGetSpeakingLocalesQuery: () => ({}),
  useGetPronunciationGuideQuery: () => ({ data: api.guide, isSuccess: true }), useSavePronunciationGuideMutation: mutation(api.saveGuide),
  useUploadGuideAudioMutation: mutation(api.upload), useDeleteGuideAudioMutation: mutation(api.remove),
  useUploadGuideWordMutation: mutation(api.uploadWord), useDeleteGuideWordMutation: mutation(api.removeWord) }));
// a recorder that has just finished when `api.blob` is set; the conversion itself needs a real browser
vi.mock("@/pages/speaking/guide/useRecorder", () => ({ useRecorder: (max: number) => ({ state: "idle", seconds: 0, level: 0, url: null,
  blob: max === 5 ? api.blob : null, start: vi.fn(), stop: vi.fn(), reset: () => { api.blob = null; } }) }));
vi.mock("@/pages/speaking/guide/wav", async (o) => ({ ...(await o<object>()), toWav: async (blob: Blob) => ({ blob, seconds: 1 }) }));

import { SpeakingQuestionPage } from "./SpeakingQuestionPage";

const open = (path: string) => render(
  <MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/question-bank" element={<p>the bank</p>} />
    <Route path="/question-bank/speaking/:questionId" element={<SpeakingQuestionPage />} />
  </Routes></MemoryRouter>);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const saveAll = async () => { await act(async () => press(t("pronunciation.saveQuestion"))); };

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(api, { on: true, question: null, guide: null, blob: null });
  URL.createObjectURL = () => "blob:word";
  api.save.mockImplementation((a: { id?: number }) => ({ id: a.id ?? 44 }));
});
afterEach(cleanup);

it("a new question: marks and a word note are saved after the question itself", async () => {
  open("/question-bank/speaking/new");
  fireEvent.change(screen.getByLabelText(new RegExp(`^${t("questionBank.question")}(?! )`)), { target: { value: "Read it" } });
  fireEvent.change(screen.getByLabelText(new RegExp(`^${t("aiSpeaking.referenceText")}`)), { target: { value: "Book a table." } });
  press(t("pronunciation.addMark", { word: "Book" }));
  press(t("pronunciation.mark.short_pause"));
  press(t("pronunciation.addMark", { word: "table." }));
  expect(screen.queryByRole("button", { name: t("pronunciation.mark.link") })).toBeNull();   // after the last word only "end"
  press(t("pronunciation.mark.end"));
  press(t("pronunciation.editWord", { word: "table." }));
  fireEvent.change(screen.getByPlaceholderText("TAY-bul"), { target: { value: "TAY-bul" } });
  fireEvent.change(screen.getByPlaceholderText("ta-ble"), { target: { value: "ta-ble" } });
  press("ta");
  press(t("pronunciation.saveWord"));
  await saveAll();
  expect(api.saveGuide).toHaveBeenCalledWith({ id: 44, show_when: "BEFORE", rhythm: {
    marks: [{ after: 0, mark: "short_pause" }, { after: 2, mark: "end" }],
    notes: [{ index: 2, hint: "TAY-bul", syllables: ["ta", "ble"], stress: 0 }], count_in_fluency: false } });
  expect(await screen.findByText("the bank")).toBeInTheDocument();
});

it("a failure after the question was created keeps the page, and Save again does not create a second one", async () => {
  api.saveGuide.mockRejectedValueOnce({ data: { detail: "no" } });
  open("/question-bank/speaking/new");
  fireEvent.change(screen.getByLabelText(new RegExp(`^${t("aiSpeaking.referenceText")}`)), { target: { value: "Hi there" } });
  press(t("pronunciation.addMark", { word: "Hi" }));
  press(t("pronunciation.mark.link"));
  await saveAll();
  expect(screen.getByRole("alert")).toBeInTheDocument();
  await saveAll();
  await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
  expect((api.save.mock.calls[1][0] as { id?: number }).id).toBe(44);
});

it("a question without any guide saves no guide; without the flag the page leads to the bank", async () => {
  open("/question-bank/speaking/new");
  fireEvent.change(screen.getByLabelText(new RegExp(`^${t("aiSpeaking.referenceText")}`)), { target: { value: "Hi there" } });
  await saveAll();
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(api.saveGuide).not.toHaveBeenCalled();
  cleanup();
  api.on = false;
  open("/question-bank/speaking/new");
  expect(screen.getByText("the bank")).toBeInTheDocument();
});

it("deleting the saved recording deletes it on Save only", async () => {
  api.question = { id: 7, question_type: "SPEAKING", text: "Read", difficulty: "MEDIUM", default_marks: "10", choices: [], topic: null, usage_count: 1,
    speaking: { reference_text: "Hi there", language: "en-US", max_recording_seconds: 30, max_attempts: 2, criteria_points: { accuracy: "4", fluency: "3", completeness: "3" } } };
  api.guide = { words: ["Hi", "there"], rhythm: { marks: [], notes: [], count_in_fluency: false }, show_when: "BEFORE", stale: false, audio_stale: false,
    audio_url: "/x.wav", audio_seconds: 4, updated_at: null, word_audio: {} };
  open("/question-bank/speaking/7");
  press(t("pronunciation.deleteAudio"));
  expect(api.remove).not.toHaveBeenCalled();
  await saveAll();
  expect(api.remove).toHaveBeenCalledWith(7);
  expect(api.upload).not.toHaveBeenCalled();
});

it("single words: one is recorded, a saved one is deleted, both on Save only", async () => {
  api.question = { id: 7, question_type: "SPEAKING", text: "Read", difficulty: "MEDIUM", default_marks: "10", choices: [], topic: null, usage_count: 1,
    speaking: { reference_text: "Hi there, you", language: "en-US", max_recording_seconds: 30, max_attempts: 2, criteria_points: { accuracy: "4", fluency: "3", completeness: "3" } } };
  api.guide = { words: ["Hi", "there,", "you"], rhythm: { marks: [], notes: [], count_in_fluency: false }, show_when: "BEFORE", stale: false, audio_stale: false,
    audio_url: null, audio_seconds: null, updated_at: null, word_audio: { hi: { url: "/hi.wav", seconds: 1 }, you: { url: "/you.wav", seconds: 1 } } };
  open("/question-bank/speaking/7");
  press(t("pronunciation.editWord", { word: "Hi" }));
  expect(screen.getByRole("button", { name: t("pronunciation.hearWord") })).toBeInTheDocument();
  press(t("pronunciation.deleteWord", { word: "Hi" }));
  expect(screen.queryByRole("button", { name: t("pronunciation.hearWord") })).toBeNull();
  const said = new Blob(["there"]);
  api.blob = said;
  press(t("pronunciation.editWord", { word: "there," }));
  expect(await screen.findByRole("button", { name: t("pronunciation.hearWord") })).toBeInTheDocument();
  expect(api.removeWord).not.toHaveBeenCalled();
  expect(api.uploadWord).not.toHaveBeenCalled();
  await saveAll();
  expect(api.removeWord.mock.calls).toEqual([[{ id: 7, word: "hi" }]]);   // "you" is left alone
  expect(api.uploadWord.mock.calls).toEqual([[{ id: 7, word: "there", audio: said }]]);
});
