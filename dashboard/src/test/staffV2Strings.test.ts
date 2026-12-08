/**
 * No hard-coded English in the v2 staff dashboard (demo feedback B): "Add to", "Module", "Create & add",
 * "Edit lecture", "Replace video file (optional)", "an uploaded video is attached", "New lecture", "Save" showed in
 * English in the Arabic dashboard because they were string literals in v1 dialogs that v2 reuses.
 *
 * A static check over the source, not a render: it sees every branch (each kind tab, upload progress, errors,
 * new vs edit, confirm texts) without fixtures, and its scope follows the imports. It starts at every v2 staff
 * file (pages/<area>/v2, components/layout/v2, components/kit) and walks their imports, so a v1 dialog, hook or
 * label table that v2 starts to reuse is checked from that moment on, with no list to keep up to date.
 *
 * In those files it fails on
 *  1. JSX text with a Latin word;
 *  2. a string or template literal that reads as English words (a capitalised word, or two words with a space)
 *     anywhere user-visible: JSX children and props, confirm/notice/error arguments, label tables. Literals that
 *     are code are skipped: imports and types, class/style/route/id-like props, object keys, comparisons,
 *     class-name and CSS-value strings, URLs, thrown Errors, and the arguments of t(), cn() and request plumbing;
 *  3. a t("key") whose key is missing from en.json or ar.json (i18next would show the English fallback).
 * Brand and language names that are right in every language go through ALLOW, with the reason; an entry that
 * no longer matches anything fails too, so the list cannot rot.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import en from "@/i18n/locales/en.json";
import ar from "@/i18n/locales/ar.json";

const SOURCES = Object.fromEntries(
  Object.entries(import.meta.glob(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}", "!../**/*.gen.ts", "!../test/**"], {
    query: "?raw", import: "default", eager: true,
  }) as Record<string, string>).map(([k, v]) => [k.replace(/^\.\.\//, ""), v]),
);

/** Where the v2 staff dashboard starts. */
const ENTRY = /^(pages\/[^/]+\/v2\/|components\/layout\/v2\/|components\/kit\/)/;
/** Imports not followed: API slices, the store and the locale module hold no screen text. */
const NOT_UI = /^(services|store|i18n)\//;

/** Right in every language; each entry says why. */
const ALLOW: { file: string; text: string; why: string }[] = [
  { file: "components/layout/v2/StaffSideNav.tsx", text: "English", why: "the language switch names English in English (lang=\"en\")" },
  { file: "pages/students/v2/ProfileActions.tsx", text: "WhatsApp", why: "brand name" },
  { file: "pages/students/v2/ProfileActions.tsx", text: "`WhatsApp ${phone}`", why: "brand name and a phone number" },
  { file: "pages/reports/v2/ReportTabsV2.tsx", text: "IDM ×", why: "product name (Internet Download Manager)" },
  // Never shown: ConfirmProvider passes both labels, translated. The fallbacks stay on this line so that it
  // merges with #143, which edits the same line; drop them once both are in.
  { file: "components/lib/ConfirmDialog.tsx", text: "Confirm", why: "unreachable fallback (see above)" },
  { file: "components/lib/ConfirmDialog.tsx", text: "Cancel", why: "unreachable fallback (see above)" },
  // Left for now: each sits on the line next to one that #143 changes, and git refuses adjacent edits from two
  // branches. Translate them (keys questionBank.editQuestion / newQuestion, courseBuilderV2.priceHintPaid /
  // priceHintFree) once #143 is in, and remove these entries.
  { file: "pages/questions/QuestionBankPage.tsx", text: "Edit question", why: "pending #143 (see above)" },
  { file: "pages/questions/QuestionBankPage.tsx", text: "New question", why: "pending #143 (see above)" },
  { file: "pages/courses/CourseBuilderPage.tsx", text: "`Students buy it for ${formatPrice(priceNum)}.`", why: "v1 course details only; pending #143" },
  { file: "pages/courses/CourseBuilderPage.tsx", text: "0 = free and open to every approved student in the audience.", why: "v1 course details only; pending #143" },
];

/* ── scope: the v2 entry files and everything they import ─────────────────────────────────────────────── */
function parse(file: string) {
  return ts.createSourceFile(file, SOURCES[file], ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function resolve(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = spec.slice(2);
  else if (spec.startsWith(".")) {
    const parts = from.split("/").slice(0, -1);
    for (const seg of spec.split("/")) {
      if (seg === "..") parts.pop();
      else if (seg !== ".") parts.push(seg);
    }
    base = parts.join("/");
  } else return null;
  if (base.includes("?")) return null; // ?raw and friends: text, not code
  return [base, `${base}.tsx`, `${base}.ts`, `${base}/index.ts`, `${base}/index.tsx`].find((c) => c in SOURCES) ?? null;
}

function staffV2Files(): string[] {
  const seen = new Set<string>();
  const queue = Object.keys(SOURCES).filter((f) => ENTRY.test(f));
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const st of parse(file).statements) {
      if (!(ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) || !st.moduleSpecifier || !ts.isStringLiteral(st.moduleSpecifier)) continue;
      if (ts.isImportDeclaration(st) ? st.importClause?.isTypeOnly : st.isTypeOnly) continue;
      const target = resolve(file, st.moduleSpecifier.text);
      if (target && !NOT_UI.test(target)) queue.push(target);
    }
  }
  return [...seen].sort();
}

/* ── what counts as English text ──────────────────────────────────────────────────────────────────────── */
const LATIN_WORD = /[A-Za-z]{2}/;
const CLASS_WORD = /[-:/[]|^(flex|grid|block|hidden|inline|truncate|uppercase|lowercase|capitalize|relative|absolute|fixed|sticky|border|rounded|shadow|italic|underline|grow|shrink|contents|transition|antialiased|solid|dashed|dotted|none|auto|transparent|inherit|group|peer|container|isolate|invisible|visible)$/;
const isClassList = (s: string) => s.trim().split(/\s+/).every((w) => CLASS_WORD.test(w));
const isCssValue = (s: string) => /var\(--|rgba?\(|color-mix\(|\b\d+(px|rem|em)\b|#[0-9a-fA-F]{3,8}\b/.test(s);
const reads = (s: string) =>
  LATIN_WORD.test(s)
  && (/[A-Za-z]{2,}[^\S\n]+[A-Za-z]{2,}/.test(s) || /(^|[^A-Za-z])[A-Z][a-z]+/.test(s))
  && !isClassList(s) && !isCssValue(s) && !/^\s*(https?:|mailto:|tel:)/.test(s);

/** Props whose value is never shown. */
const CODE_PROP = /^(className|class|style|to|href|src|id|key|type|role|name|value|accept|dir|lang|inputMode|autoComplete|htmlFor|rel|target|pattern|method|form|tabIndex|loading|viewBox|d|fill|stroke|xmlns|variant|size|tone|feature|flag|area|kind|mode|icon|as|path|data-[\w-]+|aria-(controls|labelledby|describedby|live|haspopup|current|owns))$/;
/** Calls whose arguments are never shown (or are already keys). */
const CODE_CALL = /(^|\.)(t|cn|clsx|cva|twMerge|require|log|warn|error|info|debug|append|set|get|has|delete|setItem|getItem|removeItem|setRequestHeader|querySelector|querySelectorAll|closest|addEventListener|removeEventListener|dispatchEvent|matchMedia|invalidateTags|useFeature|useFlag|useFeatureState|useModuleState|can|canArea|startsWith|endsWith|includes|split|replace|test|match|toLocaleString|toLocaleDateString|toLocaleTimeString|fetch|open|uploadWithProgress)$/;

function codeContext(node: ts.Node): boolean {
  for (let p = node.parent, child: ts.Node = node; p; child = p, p = p.parent) {
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isTypeNode(p)) return true;
    if (ts.isJsxAttribute(p)) return CODE_PROP.test(p.name.getText());
    if (ts.isCallExpression(p) && child !== p.expression && CODE_CALL.test(p.expression.getText())) return true;
    // thrown Errors are for developers: a screen shows its own t() text when it catches one
    if (ts.isNewExpression(p) && /^(\w*Error|URL|RegExp|Intl\.\w+|Date)$/.test(p.expression.getText())) return true;
    if (ts.isPropertyAssignment(p) && child === p.name) return true;
    if (ts.isPropertyAssignment(p) && CODE_PROP.test(p.name.getText())) return true;
    if (ts.isElementAccessExpression(p) && child === p.argumentExpression) return true;
    if (ts.isBinaryExpression(p) && /^(===|!==|==|!=|in)$/.test(p.operatorToken.getText())) return true;
    if (ts.isCaseClause(p)) return true;
    if (ts.isFunctionLike(p) || ts.isSourceFile(p)) return false;
  }
  return false;
}

function englishIn(file: string): string[] {
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxText(n)) {
      if (LATIN_WORD.test(n.text)) found.push(n.text.trim());
    } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      if (reads(n.text) && !codeContext(n)) found.push(n.text);
    } else if (ts.isTemplateExpression(n)) {
      const literal = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(" ");
      if (reads(literal) && !codeContext(n)) found.push(n.getText());
      n.templateSpans.forEach((s) => visit(s.expression));
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(parse(file));
  return found;
}

/* ── t() keys ─────────────────────────────────────────────────────────────────────────────────────────── */
function keysUsed(file: string): string[] {
  const keys: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && /^(t|i18n\.t)$/.test(n.expression.getText()) && n.arguments[0]) {
      const a = n.arguments[0];
      if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) keys.push(a.text);
      // a ternary of two keys: t(open ? "x.a" : "x.b")
      if (ts.isConditionalExpression(a)) for (const b of [a.whenTrue, a.whenFalse]) if (ts.isStringLiteral(b)) keys.push(b.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(parse(file));
  return keys;
}

function has(tree: unknown, key: string): boolean {
  const parts = key.split(".");
  const leaf = parts.pop()!;
  let node = tree as Record<string, unknown> | undefined;
  for (const p of parts) node = node?.[p] as Record<string, unknown> | undefined;
  if (!node || typeof node !== "object") return false;
  return typeof node[leaf] === "string" || Object.keys(node).some((k) => k.startsWith(`${leaf}_`) && typeof node![k] === "string");
}

describe("v2 staff dashboard: no hard-coded English", () => {
  const files = staffV2Files();

  it("the scope covers the v2 screens and the v1 dialogs they reuse", () => {
    for (const f of [
      "pages/courses/v2/CourseBuilderV2.tsx", "pages/library/v2/LibraryV2.tsx", "components/layout/v2/StaffShell.tsx",
      // reused v1 pieces named in the demo feedback
      "pages/courses/CourseBuilderPage.tsx", "pages/library/LibraryPage.tsx", "components/lib/Dropzone.tsx",
      "components/lib/ConfirmDialog.tsx", "pages/studio/QuestionEditor.tsx", "pages/studio/ChapterEditor.tsx",
    ]) expect(files).toContain(f);
  });

  it("every user-visible string goes through t() (or is on the allowlist, with a reason)", () => {
    const used = new Set<(typeof ALLOW)[number]>();
    const bad: string[] = [];
    for (const file of files) {
      for (const text of englishIn(file)) {
        const ok = ALLOW.find((a) => a.file === file && a.text === text);
        if (ok) used.add(ok);
        else bad.push(`${file}: ${JSON.stringify(text)}`);
      }
    }
    expect(bad).toEqual([]);
    expect(ALLOW.filter((a) => !used.has(a)).map((a) => `${a.file}: ${a.text}`), "allowlist entries that match nothing").toEqual([]);
  });

  it("every t() key they use exists in English and Arabic", () => {
    const missing: string[] = [];
    for (const file of files) {
      for (const key of keysUsed(file)) {
        for (const [lang, tree] of [["en", en], ["ar", ar]] as const) if (!has(tree, key)) missing.push(`${file}: ${lang} ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("catches the strings of the demo feedback (the check itself)", () => {
    const sample = [
      "<Modal title={`Add to ${container.label}`} />",
      'const KIND_LABEL = { module: "Module", lecture: "Lecture" };',
      '<button>{busy ? "Saving…" : "Create & add"}</button>',
      '<Field label={url ? "Replace video file (optional)" : "Video file"} />',
      '<Dropzone currentName={url ? "an uploaded video is attached" : null} />',
      "<Modal title={item ? `Edit ${kind}` : `New ${kind}`} />",
      "<button>Save</button>",
    ];
    for (const code of sample) {
      SOURCES["__sample.tsx"] = code;
      expect(englishIn("__sample.tsx"), code).not.toEqual([]);
    }
    for (const code of [
      '<div className="flex items-center gap-2" data-x="y" />',
      '<Link to={`/studio/lectures/${id}`} />',
      '<p>{t("library.save")}</p>',
      'if (kind === "Assessment") fd.append("Video file", file);',
    ]) {
      SOURCES["__sample.tsx"] = code;
      expect(englishIn("__sample.tsx"), code).toEqual([]);
    }
    delete SOURCES["__sample.tsx"];
  });
});
