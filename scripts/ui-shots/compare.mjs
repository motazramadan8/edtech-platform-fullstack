#!/usr/bin/env node
/**
 * Compares two screenshot folders (for example the flags-off artifacts of the previous release and of the new
 * one) and lists the screens that were added, removed or changed. Node only, no dependencies.
 *
 *   node scripts/ui-shots/compare.mjs <old-dir> <new-dir> [--out compare.md] [--diff <dir>] [--tolerance 8]
 *
 * Every *.png under each folder is matched by its path relative to the folder (run.mjs names a shot
 * <screen>__<pair>__<mode>__<lang>__<width>.png). A shot is "changed" when its decoded pixels differ: same bytes
 * means same image; otherwise both PNGs are decoded and compared pixel by pixel, and a pixel counts as different
 * when one of its channels moved by more than --tolerance (0-255, default 8, which absorbs anti-aliasing noise).
 * A different width or height is always a change.
 *
 * Limits: it says THAT a shot changed and where (the share of pixels and the bounding box), not whether the
 * change is right: a person looks at the changed pairs (--diff writes, per changed shot, the new image with the
 * changed pixels in red). A change smaller than the tolerance (a faint colour shift) is not reported. It only
 * means something when both runs used the same fixtures and the same runner (fixtures.mjs, run.mjs): a fixture
 * or runner change between the two releases shows up as changed screens too. Only 8-bit, non-interlaced
 * grey/RGB/RGBA PNGs are decoded (what Chrome writes).
 *
 * Writes a Markdown report to --out (default: stdout). Exit code 0 whatever the result (it is a report, not a
 * gate); 2 on a usage error.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const argv = process.argv.slice(2)
const opts = {}
const dirs = []
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) opts[argv[i].slice(2)] = argv[++i]
  else dirs.push(argv[i])
}
if (dirs.length !== 2 || dirs.some((d) => !existsSync(d) || !statSync(d).isDirectory())) {
  console.error('usage: node scripts/ui-shots/compare.mjs <old-dir> <new-dir> [--out compare.md] [--diff <dir>] [--tolerance 8]')
  process.exit(2)
}
const tolerance = Number(opts.tolerance ?? 8)
if (!(tolerance >= 0 && tolerance <= 255)) {
  console.error('--tolerance must be 0-255')
  process.exit(2)
}

function listPngs(root) {
  const found = new Map()
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.png')) found.set(path.relative(root, full).split(path.sep).join('/'), full)
    }
  }
  walk(root)
  return found
}

/** Decodes an 8-bit non-interlaced PNG to { width, height, rgba } (4 bytes per pixel). */
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG')
  let pos = 8
  let width, height, depth, type, interlace
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const kind = buf.toString('latin1', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (kind === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]
    } else if (kind === 'IDAT') idat.push(data)
    else if (kind === 'IEND') break
    pos += 12 + len
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[type]
  if (depth !== 8 || !channels || interlace !== 0) throw new Error(`unsupported PNG (depth ${depth}, colour type ${type}, interlace ${interlace})`)
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const pixels = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const out = pixels.subarray(y * stride, (y + 1) * stride)
    const prev = y ? pixels.subarray((y - 1) * stride, y * stride) : null
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[x - channels] : 0
      const b = prev ? prev[x] : 0
      const c = prev && x >= channels ? prev[x - channels] : 0
      let v = line[x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      } else if (filter !== 0) throw new Error(`bad PNG filter ${filter}`)
      out[x] = v & 0xff
    }
  }
  const rgba = Buffer.alloc(width * height * 4)
  for (let i = 0, j = 0; i < width * height; i++, j += channels) {
    const g = pixels[j]
    if (channels === 1) rgba.set([g, g, g, 255], i * 4)
    else if (channels === 2) rgba.set([g, g, g, pixels[j + 1]], i * 4)
    else if (channels === 3) rgba.set([pixels[j], pixels[j + 1], pixels[j + 2], 255], i * 4)
    else pixels.copy(rgba, i * 4, j, j + 4)
  }
  return { width, height, rgba }
}

/** Encodes RGBA pixels as a PNG (filter 0). */
function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  const chunk = (kind, data) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(data.length, 0)
    head.write(kind, 4, 'latin1')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
    return Buffer.concat([head, data, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** null when the pixels match within the tolerance, else what changed (and the diff image when asked). */
function compare(oldFile, newFile, withDiff) {
  const a = readFileSync(oldFile)
  const b = readFileSync(newFile)
  if (createHash('sha256').update(a).digest('hex') === createHash('sha256').update(b).digest('hex')) return null
  const pa = decodePng(a)
  const pb = decodePng(b)
  if (pa.width !== pb.width || pa.height !== pb.height) {
    return { note: `size ${pa.width}x${pa.height} -> ${pb.width}x${pb.height}`, pct: 100 }
  }
  const { width, height } = pa
  let count = 0, x0 = width, y0 = height, x1 = -1, y1 = -1
  const diff = withDiff ? Buffer.from(pb.rgba) : null
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    let moved = false
    for (let ch = 0; ch < 4; ch++) if (Math.abs(pa.rgba[o + ch] - pb.rgba[o + ch]) > tolerance) { moved = true; break }
    if (diff) {
      if (moved) diff.set([255, 0, 0, 255], o)
      else for (let ch = 0; ch < 3; ch++) diff[o + ch] = 255 - ((255 - diff[o + ch]) >> 2) // faded: the change stands out
    }
    if (!moved) continue
    count++
    const x = i % width, y = (i - x) / width
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  if (!count) return null
  return { note: `box x ${x0}-${x1}, y ${y0}-${y1}`, pct: (count / (width * height)) * 100, diff: diff && encodePng(width, height, diff) }
}

const [oldDir, newDir] = dirs.map((d) => path.resolve(d))
const before = listPngs(oldDir)
const after = listPngs(newDir)
const added = [...after.keys()].filter((k) => !before.has(k)).sort()
const removed = [...before.keys()].filter((k) => !after.has(k)).sort()
const changed = []
const failed = []
let same = 0
if (opts.diff) mkdirSync(opts.diff, { recursive: true })
for (const key of [...after.keys()].filter((k) => before.has(k)).sort()) {
  try {
    const r = compare(before.get(key), after.get(key), Boolean(opts.diff))
    if (!r) { same++; continue }
    changed.push({ key, ...r })
    if (r.diff) writeFileSync(path.join(opts.diff, key.replaceAll('/', '__')), r.diff)
  } catch (e) {
    failed.push(`${key}: ${e.message}`)
  }
}

const screenOf = (key) => path.basename(key, '.png').split('__')[0]
const screens = (keys) => [...new Set(keys.map(screenOf))].sort()
const lines = [
  '# Screenshot comparison',
  '',
  `- old: \`${dirs[0]}\` (${before.size} shots)`,
  `- new: \`${dirs[1]}\` (${after.size} shots)`,
  `- pixel tolerance: ${tolerance}/255 per channel`,
  '',
  `| | shots | screens |`,
  `| --- | --- | --- |`,
  `| unchanged | ${same} | |`,
  `| changed | ${changed.length} | ${screens(changed.map((c) => c.key)).join(', ')} |`,
  `| added | ${added.length} | ${screens(added).join(', ')} |`,
  `| removed | ${removed.length} | ${screens(removed).join(', ')} |`,
  ...(failed.length ? [`| not compared (error) | ${failed.length} | |`] : []),
  '',
]
if (changed.length) {
  lines.push('## Changed', '', '| shot | pixels changed | where |', '| --- | --- | --- |')
  for (const c of changed) lines.push(`| ${c.key} | ${c.pct.toFixed(3)} % | ${c.note} |`)
  lines.push('')
}
if (added.length) lines.push('## Added', '', ...added.map((k) => `- ${k}`), '')
if (removed.length) lines.push('## Removed', '', ...removed.map((k) => `- ${k}`), '')
if (failed.length) lines.push('## Not compared', '', ...failed.map((f) => `- ${f}`), '')
const report = lines.join('\n')
if (opts.out) {
  writeFileSync(opts.out, report)
  console.log(`unchanged ${same}, changed ${changed.length}, added ${added.length}, removed ${removed.length}${failed.length ? `, errors ${failed.length}` : ''}: ${opts.out}`)
} else console.log(report)
