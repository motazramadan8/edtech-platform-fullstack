/** Owner's rule (27 Dec 2026): in every table, a heading and its values start at the column's start edge (right in Arabic,
 *  left in English), numbers, amounts and buttons included. */
import { expect, it } from "vitest";

const SOURCES = import.meta.glob("../**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

it("no table cell or heading is aligned to the end, the centre or a fixed side", () => {
  const found: string[] = [];
  for (const [file, code] of Object.entries(SOURCES)) {
    if (file.includes(".test.")) continue;
    for (const [tag] of code.matchAll(/<t[hd]\b[^>]*>/g)) {
      // the one cell that spans the whole table says that it is empty: it belongs to no column
      if (!tag.includes("colSpan") && /text-(end|center|right|left)\b|textAlign: "(end|center|right|left)"/.test(tag)) found.push(`${file}: ${tag}`);
    }
    if (/\balign: "(end|center)"/.test(code)) found.push(`${file}: a column with an alignment of its own`);
  }
  expect(found).toEqual([]);
});
