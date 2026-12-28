import { expect, it } from "vitest";
import { EMPTY_GUIDE, EMPTY_NOTE, bare, fromRhythm, moveWith, splitFits, splitWords, toRhythm, type GuideDraft } from "./rhythm";

const TEXT = splitWords("I would like to book a table for two, please.");
const board: GuideDraft = {
  marks: { 2: "short_pause", 6: "link", 8: "long_pause", 9: "end" },
  notes: { 6: { hint: "TAY-bul", ipa: "/ˈteɪ.bəl/", split: "ta-ble", stress: 0 } }, countInFluency: false,
};

it("numbers the words as the server does", () => {
  expect([TEXT.length, TEXT[6], TEXT[8]]).toEqual([10, "table", "two,"]);
  expect(splitWords(" well-known —  a ... fact\n")).toEqual(["well-known", "a", "fact"]);
  expect([bare("two,"), bare("“Hi!”"), bare("don't")]).toEqual(["two", "Hi", "don't"]);
});

it("sends only what was filled in, IPA without its slashes, and reads it back", () => {
  const sent = toRhythm({ ...board, notes: { ...board.notes, 0: EMPTY_NOTE } });
  expect(sent.notes).toEqual([{ index: 6, hint: "TAY-bul", ipa: "ˈteɪ.bəl", syllables: ["ta", "ble"], stress: 0 }]);
  expect(fromRhythm(sent, 10).marks).toEqual(board.marks);
  expect(fromRhythm(sent, 3).marks).toEqual({ 2: "short_pause" });   // a shorter text: nothing past its end
  expect(toRhythm(EMPTY_GUIDE)).toEqual({ marks: [], notes: [], count_in_fluency: false });
});

it("syllables must spell the word", () => {
  expect([splitFits("ta-ble", "table"), splitFits("Two", "two,"), splitFits("", "x"), splitFits("ta-bel", "table")]).toEqual([true, true, true, false]);
});

it("the marks move with their words when the text is edited", () => {
  const longer = moveWith(board, TEXT, splitWords("Hello, I would like to book a table for two, please."));
  expect(longer.marks).toEqual({ 3: "short_pause", 7: "link", 9: "long_pause", 10: "end" });
  expect(Object.keys(longer.notes)).toEqual(["7"]);
  const reworded = moveWith(board, TEXT, splitWords("I would like to book a chair for two, please."));
  expect(reworded.marks).toEqual(board.marks);
  expect(reworded.notes).toEqual({});   // the note was about "table"
  // a mark that would now stand after the last word goes: only "end" may
  expect(moveWith(board, TEXT, TEXT.slice(0, 7)).marks).toEqual({ 2: "short_pause" });
});
