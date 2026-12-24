#!/usr/bin/env node
/**
 * White-label regression guard for the student app (frontend/src) and the staff app (dashboard/src).
 *
 * Every colour must come from a variable, not a literal: in the student app a brand-overridable one (see
 * frontend/src/index.css and clients/<slug>/brand.ts colors.theme), in the staff app the redesign tokens (ui-*
 * utilities, dashboard/src/styles/tokens.css). This check FAILS on:
 *   - hex / rgb() / rgba() / hsl() / hsla() literals in .ts/.tsx, and in .css outside custom-property
 *     declarations (`--x: …`) and outside `color-check: allow-start` … `color-check: allow-end` regions;
 *   - the fixed Captain English palette classes (chosen-blue, concrete-white, maya) in new code;
 *   - default Tailwind palette hues, except the status colours red / emerald / green / amber.
 * Existing usages are frozen per file in scripts/hardcoded-colors.allowlist.mjs (a file may drop
 * below its maximum, never exceed it).
 *
 * usage: node scripts/check-hardcoded-colors.mjs [--list]
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWLIST } from "./hardcoded-colors.allowlist.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const APPS = ["frontend/src", "dashboard/src"];
const files = APPS.flatMap((app) => [...walk(join(REPO, app))]);
const PFX = "(?:bg|text|border|from|to|via|ring|fill|stroke|shadow|outline|divide|placeholder|decoration|caret|accent)";
const RULES = {
  literal: /(?<![&\w])#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(\s*[\d.]/g,
  "captain-class": new RegExp(`\\b${PFX}-(?:chosen-blue|concrete-white|maya)\\b`, "g"),
  "tailwind-hue": new RegExp(
    `\\b${PFX}-(?:slate|gray|zinc|neutral|stone|orange|yellow|lime|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}\\b`, "g"),
};

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name)) yield p;
  }
}

/** Lines that may legitimately hold colour literals in CSS. */
function cssSkippable(lines) {
  const skip = new Set(); let inAllow = false;
  lines.forEach((l, i) => {
    if (l.includes("color-check: allow-start")) inAllow = true;
    if (inAllow || /^\s*--[\w-]+\s*:/.test(l)) skip.add(i);
    if (l.includes("color-check: allow-end")) inAllow = false;
  });
  return skip;
}

const found = new Map(); // file -> {rule: [{line, text}]}
for (const file of files) {
  const rel = relative(REPO, file);
  const lines = readFileSync(file, "utf8").split("\n");
  const skip = file.endsWith(".css") ? cssSkippable(lines) : new Set();
  lines.forEach((line, i) => {
    if (skip.has(i)) return;
    for (const [rule, re] of Object.entries(RULES)) {
      for (const m of line.matchAll(re)) {
        const byRule = found.get(rel) ?? {}; found.set(rel, byRule);
        (byRule[rule] ??= []).push({ line: i + 1, text: m[0] });
      }
    }
  });
}

const entryFor = (rel) => ALLOWLIST.find((e) => rel === e.path || (e.path.endsWith("/") && rel.startsWith(e.path)));
const failures = [];
for (const [rel, byRule] of found) {
  const entry = entryFor(rel);
  for (const [rule, hits] of Object.entries(byRule)) {
    const max = entry ? (entry.max === "*" ? Infinity : entry.max?.[rule] ?? 0) : 0;
    if (hits.length > max) failures.push({ rel, rule, hits, max });
  }
}
for (const e of ALLOWLIST) {
  if (!e.why) failures.push({ rel: e.path, rule: "allowlist", hits: [], max: 0, msg: "allowlist entry without a `why` comment" });
}

if (process.argv.includes("--list")) {
  for (const [rel, byRule] of [...found].sort()) {
    console.log(rel, Object.fromEntries(Object.entries(byRule).map(([r, h]) => [r, h.length])));
  }
}
if (failures.length) {
  console.error("✖ Hard-coded colours found. Use a brand-overridable variable instead (frontend/src/index.css,");
  console.error("  clients/<slug>/brand.ts colors.theme); in dashboard/src use the ui-* tokens (dashboard/src/styles/tokens.css).");
  console.error("  Status colours red/emerald/green/amber are allowed.\n");
  for (const f of failures) {
    if (f.msg) { console.error(`  ${f.rel}: ${f.msg}`); continue; }
    console.error(`  ${f.rel}: ${f.rule} ${f.hits.length} (allowed ${f.max})`);
    for (const h of f.hits.slice(0, 8)) console.error(`    line ${h.line}: ${h.text}`);
  }
  process.exit(1);
}
console.log(`✓ No new hard-coded colours (${files.length} files in ${APPS.join(" and ")}, ${ALLOWLIST.length} allowlist entries).`);
