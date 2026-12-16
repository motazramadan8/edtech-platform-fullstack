#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
export const LIMITS = { compressed: 15_000_000, unpacked: 40_000_000, files: 400 };

export function checkBundle(dir) {
  let files = 0;
  let bytes = 0;
  const linkedFiles = new Set();
  function visit(path) {
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) visit(join(path, name));
      return;
    }
    if (!stat.isFile()) throw new Error(`${path} is not a regular file or directory`);
    if (stat.nlink > 1) {
      const inode = `${stat.dev}:${stat.ino}`;
      if (linkedFiles.has(inode)) throw new Error(`${path} would be archived as a hard link`);
      linkedFiles.add(inode);
    }
    files++;
    bytes += stat.size;
    if (files > LIMITS.files) throw new Error("Bundle exceeds the limit of 400 files");
    if (bytes > LIMITS.unpacked) throw new Error("Bundle exceeds the limit of 40 MB unpacked");
  }
  visit(dir);
  return { files, bytes };
}

function run(command, args, options) {
  const result = spawnSync(command, args, { stdio: ["ignore", 2, 2], ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.signal ?? `exit ${result.status}`})`);
}

async function main([version, outputDir, ...extra]) {
  if (!version || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(version) || !outputDir || extra.length) {
    throw new Error("Usage: node scripts/build-brand-preview.mjs <version> <output-dir>");
  }

  const dist = join(frontend, "dist-preview");
  const output = resolve(outputDir);
  // The destination must survive Vite emptying dist-preview, and must stay outside the archived tree.
  if (output === dist || output.startsWith(`${dist}/`)) throw new Error("Output directory must be outside dist-preview");
  run(process.execPath, [join(frontend, "node_modules/vite/bin/vite.js"), "build", "--config", "vite.preview.config.ts"], { cwd: frontend });
  checkBundle(dist);

  mkdirSync(output, { recursive: true });
  const tmp = mkdtempSync(join(output, ".brand-preview-"));
  try {
    const name = `brand-preview-${version}.tar.gz`;
    const archive = join(tmp, name);
    run("tar", ["-czf", archive, "-C", dist, "."], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
    const { size } = lstatSync(archive);
    if (size > LIMITS.compressed) throw new Error("Bundle exceeds the limit of 15 MB compressed");
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(archive)) hash.update(chunk);
    const file = join(output, name);
    renameSync(archive, file);
    console.log(JSON.stringify({ file, sha256: hash.digest("hex"), size }));
  } finally {
    rmSync(tmp, { force: true, recursive: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`build-brand-preview: ${error.message}`);
    process.exitCode = 1;
  });
}
