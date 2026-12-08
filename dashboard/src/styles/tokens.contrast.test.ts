/**
 * Text contrast of the staff redesign tokens (styles/tokens.css) and of the legacy bridge (styles/legacy-bridge.css)
 * that the current dialogs drawn in the v2 overlay layer read ("Add to", "Edit lecture", the confirmation prompt).
 * Demo feedback (Supervisor 13:05, 16.png): the "Add to → Add existing" titles and the "Edit lecture" helper texts were
 * faint in those dialogs. Every text colour they use must reach WCAG 4.5:1 on every surface it is drawn on, in light
 * and in dark, for the template's colours and for the stress pair (docs/design/redesign.md §6.1).
 *
 * The CSS is evaluated as the browser would: var() with its fallback, color-mix(in srgb, …) and the brand values the
 * brand plugin writes (clients/brand-colors.ts). Nothing is pinned by hand: a token change is re-measured here.
 *
 * Placeholder and disabled: there is no placeholder or disabled colour token. Placeholders are --ui-ink-muted
 * (kit inputs: placeholder:text-ui-ink-muted; .ce-input::placeholder: --text-500, bridged to --ui-ink-muted), so
 * they are held to the full 4.5:1 below. Disabled controls are drawn at reduced opacity; WCAG 1.4.3 exempts inactive
 * components, and the last test fails if a placeholder or disabled token is ever added, so it gets measured too.
 */
import { describe, expect, it } from "vitest";
import { brandColorVars, contrast, deriveColors } from "../../../clients/brand-colors";

// Vitest serves .css imports (?raw included) as empty modules: read the files from disk (no Node types in this app's
// type-check).
const fs = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as { readFileSync: (p: string, enc: string) => string };
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd(); // the dashboard app (npm test)
const read = (rel: string) => fs.readFileSync(`${cwd}/src/${rel}`, "utf8");
const STAFF_CSS = read("styles/tokens.css");
const BRIDGE_CSS = read("styles/legacy-bridge.css");
const STUDIO_CSS = read("pages/studio/v2/studio-v2.css");
const LEGACY_CSS = read("index.css");

type Vars = Record<string, string>;

function block(css: string, selector: string): Vars {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block`);
  const body = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]));
}

const hex = (n: number[]) => "#" + n.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

function splitArgs(s: string): string[] {
  const out: string[] = []; let depth = 0; let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  return [...out, cur.trim()];
}

function resolve(value: string, vars: Vars): string {
  const v = value.trim();
  const ref = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(v);
  if (ref) return resolve(vars[ref[1]] ?? ref[2] ?? "", vars);
  const m = /^color-mix\(in srgb,\s*(.+)\)$/.exec(v);
  if (m) {
    const [a, b] = splitArgs(m[1]);
    const [ca, pa] = /^(.+?)\s+(\d+)%$/.exec(a)!.slice(1);
    const x = rgb(resolve(ca, vars)); const y = rgb(resolve(b, vars)); const p = Number(pa) / 100;
    return hex(x.map((c, i) => c * p + y[i] * (1 - p)));
  }
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  throw new Error(`cannot evaluate ${v}`);
}

const LIGHT = block(STAFF_CSS, ".staff-v2");
const DARK = { ...LIGHT, ...block(STAFF_CSS, '.staff-v2[data-staff-theme="dark"]') };
const BRIDGE = block(BRIDGE_CSS, ".staff-legacy-bridge");
const STUDIO = block(STUDIO_CSS, ".studio-v2-legacy");
const MODES = [["light", LIGHT], ["dark", DARK]] as const;
// the template's own pair, the demo pair, a teal pair, and the stress pair of docs/design/redesign.md §6.1
const PAIRS = [["#194e6b", "#98b8d4"], ["#16425b", "#e0a030"], ["#0f766e", "#fdba74"], ["#e9f5ff", "#1f2a44"]];

/** A colour getter in one mode, for one brand pair, inside an optional legacy scope (bridge or studio re-skin). */
function inScope(mode: Vars, [primary, accent]: string[], scope: Vars = {}) {
  const vars = { ...mode, ...brandColorVars(deriveColors(primary, accent)), ...scope };
  return (name: string) => resolve(`var(${name})`, vars);
}

const V2_SURFACES = ["--ui-surface-page", "--ui-surface-card", "--ui-surface-sunken"]; // the kit Dialog: bg-ui-card
const V2_TEXT = ["--ui-ink", "--ui-ink-soft", "--ui-ink-muted"];
// the current dialogs' surfaces: Modal and inputs .ce-card-raised/.ce-input (--navy-700), the studio hint box .ce-card
// (--navy-800), the hover row and secondary buttons (--navy-700 / --navy-600), the page tones (--navy-900 / -950)
const LEGACY_SURFACES = ["--navy-950", "--navy-900", "--navy-800", "--navy-700", "--navy-600"];
// titles and item names (--text-100), hints and secondary buttons (--text-300), field captions, Empty, Dropzone and
// form hints, placeholders (--text-500)
const LEGACY_TEXT = ["--text-100", "--text-300", "--text-500"];

describe.each(PAIRS)("staff tokens with primary %s / accent %s", (primary, accent) => {
  it.each(MODES)("%s: ink, ink-soft and ink-muted reach 4.5:1 on the page, the card (dialogs) and the sunken surface", (_m, mode) => {
    const get = inScope(mode, [primary, accent]);
    for (const bg of V2_SURFACES) for (const fg of V2_TEXT) {
      expect(contrast(get(fg), get(bg)), `${fg} ${get(fg)} on ${bg} ${get(bg)}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(MODES)("%s: the current dialogs in the overlay layer (legacy bridge) reach 4.5:1 on each of their surfaces", (_m, mode) => {
    const get = inScope(mode, [primary, accent], BRIDGE);
    for (const bg of LEGACY_SURFACES) for (const fg of LEGACY_TEXT) {
      expect(contrast(get(fg), get(bg)), `${fg} ${get(fg)} on ${bg} ${get(bg)}`).toBeGreaterThanOrEqual(4.5);
    }
    // the shared-content warning, ErrorBox and Dropzone errors, on the dialog card
    for (const fg of ["--legacy-warn-ink", "--legacy-bad-ink", "--legacy-good-ink"]) {
      expect(contrast(get(fg), get("--navy-700")), `${fg} on the dialog`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(MODES)("%s: the studio's dialogs (studio-v2.css re-skin inside the layer) reach 4.5:1 too", (_m, mode) => {
    const get = inScope(mode, [primary, accent], { ...BRIDGE, ...STUDIO });
    for (const bg of LEGACY_SURFACES) for (const fg of LEGACY_TEXT) {
      expect(contrast(get(fg), get(bg)), `${fg} ${get(fg)} on ${bg} ${get(bg)}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("what the measurement stands on", () => {
  it("the bridge gives every legacy palette colour of index.css a redesign token (no navy, grey or blue is left over)", () => {
    const legacy = Object.keys(block(LEGACY_CSS, ":root")).filter((k) => !/^--(color|font|shadow)-ui/.test(k));
    expect(legacy.length).toBeGreaterThan(15);
    expect(legacy.filter((k) => !(k in BRIDGE))).toEqual([]);
    for (const [k, v] of Object.entries(BRIDGE)) expect(v, k).toMatch(/^var\(--ui-[\w-]+\)$|^transparent$/);
  });

  it("the dialog surfaces measured above are the ones the legacy classes paint", () => {
    const rule = (sel: string) => LEGACY_CSS.slice(LEGACY_CSS.indexOf(`${sel} {`), LEGACY_CSS.indexOf("}", LEGACY_CSS.indexOf(`${sel} {`)));
    expect(rule(".ce-card-raised")).toContain("background: var(--navy-700)");
    expect(rule(".ce-card")).toContain("background: var(--navy-800)");
    expect(rule(".ce-input")).toContain("background: var(--navy-700)");
    expect(LEGACY_CSS).toContain(".ce-input::placeholder { color: var(--text-500); }");
    expect(rule(".btn-secondary")).toContain("color: var(--text-300)");
  });

  it("there is no placeholder or disabled colour token (they would need their own measurement)", () => {
    const names = Object.keys({ ...LIGHT, ...DARK, ...BRIDGE });
    expect(names.filter((k) => /placeholder|disabled/.test(k))).toEqual([]);
  });
});
