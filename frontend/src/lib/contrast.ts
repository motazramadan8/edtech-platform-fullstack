// WCAG contrast between two computed CSS colours, as getComputedStyle reports them
// ("rgb(…)", "rgba(…)" or "color(srgb …)"). Unknown formats return null.

export type Rgba = [number, number, number, number];

export function parseCssColor(value: string): Rgba | null {
  const v = value.trim();
  let m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (m) return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255, alpha(m[4])];
  m = v.match(/^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), alpha(m[4])];
  return null;
}

function alpha(a?: string): number {
  if (a === undefined) return 1;
  return a.endsWith("%") ? Number(a.slice(0, -1)) / 100 : Number(a);
}

/** Paint `top` over an opaque `bottom`. */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3];
  return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat(1) as Rgba;
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The opaque background behind `el`: ancestors' background colours composited, white if none is opaque.
 *  Null when it cannot be known: an image or gradient, or a colour format this file does not read. */
export function backdropOf(el: Element): Rgba | null {
  const layers: Rgba[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.backgroundImage && style.backgroundImage !== "none") return null;
    const c = parseCssColor(style.backgroundColor);
    if (!c) return null;
    if (c && c[3] > 0) {
      layers.push(c);
      if (c[3] >= 1) break;
    }
  }
  return layers.reduceRight<Rgba>((under, layer) => over(layer, under), [1, 1, 1, 1]);
}
