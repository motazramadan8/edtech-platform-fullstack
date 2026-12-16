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
export interface TestimonialsSection extends SectionBase {
  type: "testimonials";
  rating?: { value: string; label: string };
  items: { quote: string; name: string; role?: string }[];
}
export type Section = PillarsSection | ChecklistSection | CardsSection | TestimonialsSection;

export interface LandingContent {
  schema: "edtech-landing/1";
  template: "standard/1";
  theme: "light" | "follow";
  palette: { light: Roles; dark?: Roles };
  hero: { lead: string; line1: string; line2: string; words: string[]; portrait: Portrait; pillars: string[] };
  cta: { label: string; href: string };
  marquee?: string[] | null;
  sections: Section[];
  finale?: { title: string; body?: string };
  footer?: { tagline?: string };
}

type Obj = Record<string, unknown>;

const fail = (path: string, what: string): never => {
  throw new Error(`landing.json: ${path} ${what}`);
};
const obj = (v: unknown, path: string): Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : fail(path, "must be an object");
const str = (v: unknown, path: string): string =>
  typeof v === "string" && v.length > 0 ? v : fail(path, "must be a non-empty string");
const optStr = (o: Obj, key: string, path: string): string | undefined =>
  o[key] === undefined ? undefined : str(o[key], `${path}.${key}`);
const list = <T,>(v: unknown, path: string, each: (item: unknown, at: string) => T, min = 0): T[] => {
  if (!Array.isArray(v)) return fail(path, "must be an array");
  if (v.length < min) fail(path, `needs at least ${min} item(s)`);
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
  const portrait = obj(hero.portrait, "hero.portrait");
  const cta = obj(root.cta, "cta");
  const dark = palette.dark === undefined ? undefined : roles(palette.dark, "palette.dark");
  if (theme === "follow" && !dark) fail("palette.dark", 'is required when theme is "follow"');
  const finale = root.finale === undefined ? undefined : obj(root.finale, "finale");
  const footer = root.footer === undefined ? undefined : obj(root.footer, "footer");
  const marquee = root.marquee === undefined || root.marquee === null ? null : list(root.marquee, "marquee", str);
  return {
    schema: "edtech-landing/1",
    template: "standard/1",
    theme: theme as "light" | "follow",
    palette: { light: roles(palette.light, "palette.light"), dark },
    hero: {
      lead: str(hero.lead, "hero.lead"),
      line1: str(hero.line1, "hero.line1"),
      line2: str(hero.line2, "hero.line2"),
      words: list(hero.words, "hero.words", str, 1),
      portrait: { src: str(portrait.src, "hero.portrait.src"), fallback: optStr(portrait, "fallback", "hero.portrait"), alt: str(portrait.alt, "hero.portrait.alt") },
      pillars: list(hero.pillars, "hero.pillars", str),
    },
    cta: { label: str(cta.label, "cta.label"), href: str(cta.href, "cta.href") },
    marquee,
    sections: list(root.sections, "sections", section, 1),
    finale: finale && { title: str(finale.title, "finale.title"), body: optStr(finale, "body", "finale") },
    footer: footer && { tagline: optStr(footer, "tagline", "footer") },
  };
}
