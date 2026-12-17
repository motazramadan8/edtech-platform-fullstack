import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkBundle, LIMITS } from "../build-brand-preview.mjs";

function temporaryDist(t) {
  const dir = mkdtempSync(join(tmpdir(), "brand-preview-test-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

test("counts regular files and sums their unpacked size", (t) => {
  const dir = temporaryDist(t);
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), "html");
  writeFileSync(join(dir, "assets", "index.js"), "script");
  assert.deepEqual(checkBundle(dir), { files: 2, bytes: 10 });
});

test("refuses a symlink", (t) => {
  const dir = temporaryDist(t);
  symlinkSync(".", join(dir, "linked"));
  assert.throws(() => checkBundle(dir), /linked.*regular file or directory/);
});

test("refuses more than 400 files", (t) => {
  const dir = temporaryDist(t);
  for (let i = 0; i <= LIMITS.files; i++) writeFileSync(join(dir, String(i)), "");
  assert.throws(() => checkBundle(dir), /exceeds .*400 files/);
});

test("refuses more than 40 MB unpacked", (t) => {
  const dir = temporaryDist(t);
  writeFileSync(join(dir, "too-large"), Buffer.alloc(LIMITS.unpacked + 1));
  assert.throws(() => checkBundle(dir), /exceeds .*40 MB unpacked/);
});

test("refuses a pair of files that tar would encode as a hard link", (t) => {
  const dir = temporaryDist(t);
  writeFileSync(join(dir, "first"), "one inode");
  linkSync(join(dir, "first"), join(dir, "second"));
  assert.throws(() => checkBundle(dir), /would be archived as a hard link/);
});
