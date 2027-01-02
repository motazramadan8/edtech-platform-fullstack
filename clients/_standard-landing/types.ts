/**
 * The standard landing's content: `LandingContent` mirrors clients/landing.schema.json (edtech-landing/1) and
 * `parseLanding` narrows an unknown value (a JSON import's inferred type is too wide for a typed prop) into it.
 * The schema and scripts/check-brand.py are the real gate (lengths, patterns, contrast); this parser only
 * guarantees the shape the components rely on, and throws a readable error when it is wrong.
 */

export interface Roles {
  brand: string;
  brandText: string;
  deep: string;
  accent: string;
  onAccent: string;
  surface: string;
  surfaceAlt: string;
  ink: string;
  body: string;
}

/** The fixed set of icons a landing may name (drawn by the template, see Icons.tsx): no client uploads for icons. */
export const ICON_NAMES = ["play", "bolt", "chart", "target", "layers", "steps", "book", "check"] as const;
export type IconName = (typeof ICON_NAMES)[number];
export interface IconText {
  icon: IconName;
  text: string;
}

export interface Portrait {
  src: string;
  fallback?: string;
  alt: string;
}

interface SectionBase {
  id: string;
  nav?: string;
  kicker?: string;
  title: string;
}
export interface PillarsSection extends SectionBase {
  type: "pillars";
  items: { title: string; body: string }[];
}
export interface ChecklistSection extends SectionBase {
  type: "checklist";
  lead?: string;
  items: string[];
}
export interface CardsSection extends SectionBase {
  type: "cards";
  items: { title: string; body: string; cta?: string }[];
}
export interface LevelsSection extends SectionBase {
  type: "levels";
  items: {
    image?: string;
    title: string;
    desc: string;
    tags: string[];
    cta: { text: string; href: string };
  }[];
}
export interface TestimonialsSection extends SectionBase {
  type: "testimonials";
  rating?: { value: string; label: string };
  items: { quote: string; name: string; role?: string }[];
}
export type Section = PillarsSection | ChecklistSection | CardsSection | LevelsSection | TestimonialsSection;

/**
 * `classic` (the default): portrait centred, numbered pillars, the headline across the bottom (words + pillars).
 * `showcase`: a bright hero with the headline beside the portrait, an optional underlined phrase, icon features, glass
 * chips, a large overlay word and pixel accents (chips + features + overlayWord).
 */
export interface Hero {
  layout: "classic" | "showcase";
  lead: string;
  line1: string;
  line2: string;
  words: string[];
  portrait: Portrait;
  pillars: string[];
  underline?: string;
  overlayWord?: string;
  chips: IconText[];
  features: IconText[];
  pixelAccents: boolean;
  parallax: boolean;
}

export interface LandingContent {
  schema: "edtech-landing/1";
  template: "standard/1";
  theme: "light" | "follow";
  brand?: { navName?: string };
  palette: { light: Roles; dark?: Roles };
  hero: Hero;
  cta: { label: string; href: string; navLabel?: string };
  marquee?: string[] | null;
  sections: Section[];
  finale?: { title: string; body?: string };
  footer?: { tagline?: string; bigName?: string };
}

export type Obj = Record<string, unknown>;

export const fail = (path: string, what: string): never => {
  throw new Error(`landing.json: ${path} ${what}`);
};
export const obj = (v: unknown, path: string): Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : fail(path, "must be an object");
export const str = (v: unknown, path: string): string =>
  typeof v === "string" && v.length > 0 ? v : fail(path, "must be a non-empty string");
export function text(v: unknown, path: string, max: number): string {
  const value = str(v, path);
  const chars = Array.from(value);
  if (chars.length > max) fail(path, `must be at most ${max} characters`);
  if (chars.some((char) => char.charCodeAt(0) < 32 || "\x7f<>`".includes(char)) || value.includes("${")) {
    fail(path, "must be plain text");
  }
  return value;
}
const optStr = (o: Obj, key: string, path: string): string | undefined =>
  o[key] === undefined ? undefined : str(o[key], `${path}.${key}`);
export const list = <T,>(v: unknown, path: string, each: (item: unknown, at: string) => T, min = 0, max = Infinity): T[] => {
  if (!Array.isArray(v)) return fail(path, "must be an array");
  if (v.length < min) fail(path, `needs at least ${min} item(s)`);
  if (v.length > max) fail(path, `needs at most ${max} item(s)`);
  return v.map((item, i) => each(item, `${path}[${i}]`));
};

const ROLE_KEYS = ["brand", "brandText", "deep", "accent", "onAccent", "surface", "surfaceAlt", "ink", "body"] as const;
function roles(v: unknown, path: string): Roles {
  const o = obj(v, path);
  const out = {} as Roles;
  for (const key of ROLE_KEYS) {
    const value = str(o[key], `${path}.${key}`);
    if (!/^#[0-9a-fA-F]{6}$/.test(value)) fail(`${path}.${key}`, "must be a #rrggbb colour");
    out[key] = value;
  }
  return out;
}

function iconText(v: unknown, path: string): IconText {
  const o = obj(v, path);
  const icon = o.icon;
  if (!(ICON_NAMES as readonly unknown[]).includes(icon)) fail(`${path}.icon`, `must be one of ${ICON_NAMES.join(", ")}`);
  return { icon: icon as IconName, text: str(o.text, `${path}.text`) };
}

function level(v: unknown, path: string): LevelsSection["items"][number] {
  const o = obj(v, path);
  const image = optStr(o, "image", path);
  if (image && (image.length > 120 || !/^\/[\w-]+(\/[\w-]+)*\.(png|webp|jpg|avif)$/.test(image))) {
    fail(`${path}.image`, "must be a local image path");
  }
  const cta = obj(o.cta, `${path}.cta`);
  const href = str(cta.href, `${path}.cta.href`);
  if (!/^(\/(?!\/)[a-z0-9/-]*|#[a-z][a-z0-9-]*)$/.test(href)) {
    fail(`${path}.cta.href`, "must be an app route or section anchor");
  }
  return {
    image,
    title: text(o.title, `${path}.title`, 60),
    desc: text(o.desc, `${path}.desc`, 240),
    tags: list(o.tags, `${path}.tags`, (tag, at) => text(tag, at, 24), 0, 3),
    cta: { text: text(cta.text, `${path}.cta.text`, 30), href },
  };
}

function section(v: unknown, path: string): Section {
  const o = obj(v, path);
  const base = { id: str(o.id, `${path}.id`), nav: optStr(o, "nav", path), kicker: optStr(o, "kicker", path), title: str(o.title, `${path}.title`) };
  const type = o.type;
  if (type === "pillars") {
    return { ...base, type, items: list(o.items, `${path}.items`, (i, at) => ({ title: str(obj(i, at).title, `${at}.title`), body: str(obj(i, at).body, `${at}.body`) }), 1) };
  }
  if (type === "checklist") {
    return { ...base, type, lead: optStr(o, "lead", path), items: list(o.items, `${path}.items`, str, 1) };
  }
  if (type === "cards") {
    return {
      ...base,
      type,
      items: list(o.items, `${path}.items`, (i, at) => ({ title: str(obj(i, at).title, `${at}.title`), body: str(obj(i, at).body, `${at}.body`), cta: optStr(obj(i, at), "cta", at) }), 1),
    };
  }
  if (type === "levels") {
    return { ...base, type, items: list(o.items, `${path}.items`, level, 1, 6) };
  }
  if (type === "testimonials") {
    const rating = o.rating === undefined ? undefined : obj(o.rating, `${path}.rating`);
    return {
      ...base,
      type,
      rating: rating && { value: str(rating.value, `${path}.rating.value`), label: str(rating.label, `${path}.rating.label`) },
      items: list(o.items, `${path}.items`, (i, at) => ({ quote: str(obj(i, at).quote, `${at}.quote`), name: str(obj(i, at).name, `${at}.name`), role: optStr(obj(i, at), "role", at) }), 1),
    };
  }
  return fail(`${path}.type`, "is not a known section type");
}

export function parseLanding(content: unknown): LandingContent {
  const root = obj(content, "$");
  if (root.schema !== "edtech-landing/1") fail("schema", 'must be "edtech-landing/1"');
  if (root.template !== "standard/1") fail("template", 'must be "standard/1"');
  const theme = root.theme;
  if (theme !== "light" && theme !== "follow") fail("theme", 'must be "light" or "follow"');
  const palette = obj(root.palette, "palette");
  const hero = obj(root.hero, "hero");
  const layout = hero.layout === undefined ? "classic" : hero.layout;
  if (layout !== "classic" && layout !== "showcase") return fail("hero.layout", 'must be "classic" or "showcase"');
  const showcase = layout === "showcase";
  const { parallax = false } = hero;
  if (typeof parallax !== "boolean") return fail("hero.parallax", "must be a boolean");
  const portrait = obj(hero.portrait, "hero.portrait");
  const cta = obj(root.cta, "cta");
  const brand = root.brand === undefined ? undefined : obj(root.brand, "brand");
  const dark = palette.dark === undefined ? undefined : roles(palette.dark, "palette.dark");
  if (theme === "follow" && !dark) fail("palette.dark", 'is required when theme is "follow"');
  const finale = root.finale === undefined ? undefined : obj(root.finale, "finale");
  const footer = root.footer === undefined ? undefined : obj(root.footer, "footer");
  const marquee = root.marquee === undefined || root.marquee === null ? null : list(root.marquee, "marquee", str);
  return {
    schema: "edtech-landing/1",
    template: "standard/1",
    theme: theme as "light" | "follow",
    brand: brand && { navName: brand.navName === undefined ? undefined : text(brand.navName, "brand.navName", 40) },
    palette: { light: roles(palette.light, "palette.light"), dark },
    hero: {
      layout,
      lead: str(hero.lead, "hero.lead"),
      line1: str(hero.line1, "hero.line1"),
      line2: str(hero.line2, "hero.line2"),
      words: showcase && hero.words === undefined ? [] : list(hero.words, "hero.words", str, 1),
      portrait: { src: str(portrait.src, "hero.portrait.src"), fallback: optStr(portrait, "fallback", "hero.portrait"), alt: str(portrait.alt, "hero.portrait.alt") },
      pillars: showcase && hero.pillars === undefined ? [] : list(hero.pillars, "hero.pillars", str),
      underline: optStr(hero, "underline", "hero"),
      overlayWord: showcase ? str(hero.overlayWord, "hero.overlayWord") : optStr(hero, "overlayWord", "hero"),
      chips: hero.chips === undefined && !showcase ? [] : list(hero.chips, "hero.chips", iconText, showcase ? 1 : 0),
      features: hero.features === undefined && !showcase ? [] : list(hero.features, "hero.features", iconText, showcase ? 1 : 0),
      pixelAccents: hero.pixelAccents === true,
      parallax,
    },
    cta: { label: str(cta.label, "cta.label"), href: str(cta.href, "cta.href"), navLabel: optStr(cta, "navLabel", "cta") },
    marquee,
    sections: list(root.sections, "sections", section, 1),
    finale: finale && { title: str(finale.title, "finale.title"), body: optStr(finale, "body", "finale") },
    footer: footer && { tagline: optStr(footer, "tagline", "footer"), bigName: optStr(footer, "bigName", "footer") },
  };
}
