#!/usr/bin/env node
/**
 * Client isolation check (blocking in CI): a client's build output contains no other client's files or names.
 *
 *   node scripts/check-client-isolation.mjs <student|dashboard> <slug>=<buildDir> [<slug>=<buildDir> ...]
 *
 * Files: every file under clients/<slug>/public/<student|dashboard>/ is identified by its SHA-256, so a copy
 * that was renamed or moved is still caught. A build fails when it holds a file whose content belongs to other
 * clients and not to itself, or when it holds none of its own files (publicDir is not wired to the client folder).
 *
 * Names: each clients/<slug>/brand.ts gives the client's names (display name, legalName, legalNameEn,
 * copy.teamName). A build fails when any file in it contains another client's name, case-insensitive, as
 * UTF-8 text or as a JS \uXXXX escape (bundlers may escape non-ASCII text). Needs Node with TypeScript type
 * stripping (22.18+, or --experimental-strip-types) to import brand.ts.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [variant, ...builds] = process.argv.slice(2);
if (!["student", "dashboard"].includes(variant) || builds.length === 0 || builds.some((b) => !b.includes("="))) {
  console.error("usage: check-client-isolation.mjs <student|dashboard> <slug>=<buildDir> ...");
  process.exit(2);
}

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : [p];
  });
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");

/* content hash → { owners: Set<slug>, paths: string[] } over every client folder */
const clientsDir = path.join(root, "clients");
const slugs = readdirSync(clientsDir).filter((d) => existsSync(path.join(clientsDir, d, "brand.ts")));
const owned = new Map();
for (const slug of slugs) {
  const dir = path.join(clientsDir, slug, "public", variant);
  if (!existsSync(dir)) continue;
  for (const f of files(dir)) {
    const h = sha(f);
    const e = owned.get(h) ?? { owners: new Set(), paths: [] };
    e.owners.add(slug);
    e.paths.push(path.relative(root, f));
    owned.set(h, e);
  }
}

/* client → names from its brand.ts; each name → the byte patterns searched for (lower-cased, latin1 view) */
const names = new Map();
for (const slug of slugs) {
  const { BRAND: b } = await import(pathToFileURL(path.join(clientsDir, slug, "brand.ts")).href);
  const list = [`${b.name.primary} ${b.name.accent}`.trim(), b.legalName, b.legalNameEn, b.copy?.teamName];
  names.set(slug, [...new Set(list.filter((n) => typeof n === "string" && n.trim().length >= 4).map((n) => n.trim()))]);
}
const patterns = (name) => {
  const utf8 = Buffer.from(name.toLowerCase(), "utf8").toString("latin1");
  const escaped = [...name.toLowerCase()].map((c) => (c.charCodeAt(0) > 127 ? `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}` : c)).join("");
  return [...new Set([utf8, escaped])];
};

let failed = false;
for (const arg of builds) {
  const [slug, out] = arg.split("=");
  if (!slugs.includes(slug)) { console.error(`✗ unknown client "${slug}"`); failed = true; continue; }
  if (!existsSync(out) || !statSync(out).isDirectory()) { console.error(`✗ ${slug}: no build at ${out}`); failed = true; continue; }
  const leaks = [];
  let own = 0;
  const all = files(out);
  const others = [...names].filter(([s]) => s !== slug).flatMap(([s, ns]) => ns.map((n) => [s, n, patterns(n)]));
  for (const f of all) {
    const text = readFileSync(f).toString("latin1").toLowerCase();
    for (const [s, n, pats] of others) {
      if (pats.some((p) => text.includes(p))) leaks.push(`${path.relative(out, f)}  contains "${n}" (clients/${s}/brand.ts)`);
    }
    const e = owned.get(sha(f));
    if (!e) continue;
    if (e.owners.has(slug)) own++;
    else leaks.push(`${path.relative(out, f)}  (= ${e.paths.join(", ")})`);
  }
  if (leaks.length) {
    failed = true;
    console.error(`✗ ${slug} (${variant}): ${leaks.length} file(s) or name(s) of other clients in the build:`);
    for (const l of leaks) console.error(`    ${l}`);
  } else if (own === 0) {
    failed = true;
    console.error(`✗ ${slug} (${variant}): none of clients/${slug}/public/${variant}/ is in the build (publicDir not wired?)`);
  } else {
    console.log(`✓ ${slug} (${variant}): ${all.length} files, ${own} from its own folder; no other client's files or names (${others.length} names checked)`);
  }
}
process.exit(failed ? 1 : 0);
