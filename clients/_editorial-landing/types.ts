/**
 * The editorial landing's content: clients/<slug>/landing.json with `template: "editorial/1"`, described by
 * clients/landing.editorial.schema.json. The schema and scripts/check-brand.py are the gate for a committed file; this
 * parser guards what the page relies on and throws a readable error, because the same document may also arrive at run time.
 *
 * Plain data only: text is never HTML, images are paths on the site's own origin, the mark is SVG path data.
 * Contact details, names and payment numbers are refused here: they live in brand.ts and the server's settings.
 */
import { fail, list, obj, str, text as plainText, type Obj } from "../_standard-landing/types";
import { ROLE_KEYS, SHADE_KEYS, type Colours } from "./colours";

export const SCHEMA = "edtech-landing-editorial/1";
export const TEMPLATE = "editorial/1";
export type Lang = "ar" | "en";

/** The brand's letter mark, drawn stroke by stroke in the intro. `facet` is the lighter second shape on top of `base`. */
export interface Mark {
  width: number;
  height: number;
  base: string;
  facet?: string;
}
export interface Review {
  quote: string;
  name: string;
  role?: string;
}

/** The content in the one language the page shows. A section that is not in the file is undefined: it is not rendered. */
export interface EditorialContent {
  lang: Lang;
  colours: Colours;
  mark?: Mark;
  art?: "london";
  cta: { label: string; href: string; navLabel: string; footerLabel: string; menuLabel?: string };
  hero: {
    title: { line1: string; line2?: string; highlight?: string };
    lead: string;
    words: string[];
    headline?: { line1: string; line2?: string; spoken: string };
    portrait: { src: string; alt: string; width: number; height: number };
    pillarsLabel?: string;
  };
  pillars: { title: string; body: string }[];
  marquee?: { words: string[]; label: string; summary: string };
  learn?: { nav?: string; kicker?: string; title: string; highlight?: string };
  chapter?: { nav?: string; line1: string; line2?: string; outcomes: string[]; motto?: string };
  testimonials?: { nav?: string; title: string; featured: Review; rating?: { value: string; label: string }; items: Review[] };
  finale?: { badge?: string; line1: string; line2?: string; highlight?: string };
  footer: { tagline?: string; bigName?: string };
}

const IMAGE = /^\/[\w-]+(\/[\w-]+)*\.(png|webp|jpg|avif)$/;
const ROUTE = /^\/(?!\/)[a-z0-9/-]*$/;
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/;
/** An e-mail or handle, a web address, or a run of digits long enough to be a phone, account or wallet number. */
const CONTACT = /@\S|https?:|www\.|(?:\p{Nd}[\s().+-]*){9,}/iu;

/** A text: { en?, ar? }. Every language written is checked; the one the page shows must be there. */
function localized(lang: Lang) {
  const read = (v: unknown, path: string, max: number): string => {
    const o = obj(v, path);
    for (const key of Object.keys(o)) {
      if (key !== "en" && key !== "ar") fail(`${path}.${key}`, "is not a known language");
      const value = plainText(o[key], `${path}.${key}`, max);
      if (CONTACT.test(value)) fail(`${path}.${key}`, "must not hold contact details or payment numbers");
    }
    if (o[lang] === undefined) fail(path, `has no "${lang}" text`);
    return o[lang] as string;
  };
  const optional = (o: Obj, key: string, path: string, max: number): string | undefined =>
    o[key] === undefined ? undefined : read(o[key], `${path}.${key}`, max);
  return { read, optional };
}

function colours(v: unknown): Colours {
  const o = obj(v, "palette.light");
  const hex = (key: string): string => {
    const value = str(o[key], `palette.light.${key}`);
    return /^#[0-9a-fA-F]{6}$/.test(value) ? value : fail(`palette.light.${key}`, "must be a #rrggbb colour");
  };
  const out: Record<string, string> = {};
  for (const key of ROLE_KEYS) out[key] = hex(key);
  for (const key of SHADE_KEYS) if (o[key] !== undefined) out[key] = hex(key);
  return out as unknown as Colours;
}

const size = (v: unknown, path: string): number =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 10000 ? v : fail(path, "must be a whole number of pixels");

function mark(v: unknown): Mark {
  const o = obj(v, "mark");
  const shape = (key: string): string => {
    const d = str(o[key], `mark.${key}`);
    return d.length <= 2000 && PATH_DATA.test(d) ? d : fail(`mark.${key}`, "must be SVG path data");
  };
  return {
    width: size(o.width, "mark.width"),
    height: size(o.height, "mark.height"),
    base: shape("base"),
    facet: o.facet === undefined ? undefined : shape("facet"),
  };
}

/** `appLang` is the app's own language; it is used only when the file says `"language": "follow"`. */
export function parseEditorial(raw: unknown, appLang: Lang): EditorialContent {
  const root = obj(raw, "$");
  if (root.schema !== SCHEMA) fail("schema", `must be "${SCHEMA}"`);
  if (root.template !== TEMPLATE) fail("template", `must be "${TEMPLATE}"`);
  const { language } = root;
  if (language !== "en" && language !== "ar" && language !== "follow") return fail("language", 'must be "en", "ar" or "follow"');
  const lang: Lang = language === "follow" ? appLang : language;
  const { read, optional } = localized(lang);
  const part = (key: string): Obj | undefined => (root[key] === undefined ? undefined : obj(root[key], key));
  const texts = (v: unknown, path: string, max: number, least: number, most: number) =>
    list(v, path, (item, at) => read(item, at, max), least, most);

  const ctaIn = obj(root.cta, "cta");
  const href = str(ctaIn.href, "cta.href");
  if (!ROUTE.test(href)) fail("cta.href", "must be an app route");
  const label = read(ctaIn.label, "cta.label", 40);

  const heroIn = obj(root.hero, "hero");
  const title = obj(heroIn.title, "hero.title");
  const portrait = obj(heroIn.portrait, "hero.portrait");
  const src = str(portrait.src, "hero.portrait.src");
  if (src.length > 120 || !IMAGE.test(src)) fail("hero.portrait.src", "must be a local image path");
  const headlineIn = heroIn.headline === undefined ? undefined : obj(heroIn.headline, "hero.headline");
  const headline = headlineIn && {
    line1: read(headlineIn.line1, "hero.headline.line1", 22),
    line2: optional(headlineIn, "line2", "hero.headline", 14),
    spoken: optional(headlineIn, "spoken", "hero.headline", 80),
  };

  const marquee = part("marquee");
  const words = marquee && texts(marquee.words, "marquee.words", 30, 3, 12);
  const learn = part("learn");
  const chapter = part("chapter");
  const reviews = part("testimonials");
  const rating = reviews?.rating === undefined ? undefined : obj(reviews.rating, "testimonials.rating");
  const ratingValue = rating && str(rating.value, "testimonials.rating.value");
  if (ratingValue !== undefined && !/^[0-5](\.[0-9])?$/.test(ratingValue)) fail("testimonials.rating.value", "must be 0 to 5");
  const review = (v: unknown, path: string): Review => {
    const o = obj(v, path);
    return { quote: read(o.quote, `${path}.quote`, 280), name: read(o.name, `${path}.name`, 60), role: optional(o, "role", path, 60) };
  };
  const finale = part("finale");
  const footer = part("footer") ?? {};
  if (root.art !== undefined && root.art !== "london") fail("art", 'must be "london"');

  return {
    lang,
    colours: colours(obj(root.palette, "palette").light),
    mark: root.mark === undefined ? undefined : mark(root.mark),
    art: root.art as "london" | undefined,
    cta: {
      label,
      href,
      navLabel: optional(ctaIn, "navLabel", "cta", 40) ?? label,
      footerLabel: optional(ctaIn, "footerLabel", "cta", 40) ?? label,
      menuLabel: optional(ctaIn, "menuLabel", "cta", 24),
    },
    hero: {
      title: {
        line1: read(title.line1, "hero.title.line1", 40),
        line2: optional(title, "line2", "hero.title", 40),
        highlight: optional(title, "highlight", "hero.title", 40),
      },
      lead: read(heroIn.lead, "hero.lead", 240),
      words: heroIn.words === undefined ? [] : texts(heroIn.words, "hero.words", 30, 1, 4),
      headline: headline && { ...headline, spoken: headline.spoken ?? [headline.line1, headline.line2].filter(Boolean).join(" ") },
      portrait: {
        src,
        alt: read(portrait.alt, "hero.portrait.alt", 120),
        width: size(portrait.width, "hero.portrait.width"),
        height: size(portrait.height, "hero.portrait.height"),
      },
      pillarsLabel: optional(heroIn, "pillarsLabel", "hero", 60),
    },
    pillars: root.pillars === undefined ? [] : list(root.pillars, "pillars", (v, at) => ({
      title: read(obj(v, at).title, `${at}.title`, 60),
      body: read(obj(v, at).body, `${at}.body`, 240),
    }), 1, 3),
    marquee: marquee && words && {
      words,
      label: optional(marquee, "label", "marquee", 80) ?? words.join(", "),
      summary: optional(marquee, "summary", "marquee", 240) ?? `${words.join(". ")}.`,
    },
    learn: learn && {
      nav: optional(learn, "nav", "learn", 30),
      kicker: optional(learn, "kicker", "learn", 40),
      title: read(learn.title, "learn.title", 80),
      highlight: optional(learn, "highlight", "learn", 80),
    },
    chapter: chapter && {
      nav: optional(chapter, "nav", "chapter", 30),
      line1: read(chapter.line1, "chapter.line1", 60),
      line2: optional(chapter, "line2", "chapter", 60),
      outcomes: chapter.outcomes === undefined ? [] : texts(chapter.outcomes, "chapter.outcomes", 60, 1, 6),
      motto: optional(chapter, "motto", "chapter", 60),
    },
    testimonials: reviews && {
      nav: optional(reviews, "nav", "testimonials", 30),
      title: read(reviews.title, "testimonials.title", 80),
      featured: review(reviews.featured, "testimonials.featured"),
      rating: rating && { value: ratingValue!, label: read(rating.label, "testimonials.rating.label", 40) },
      items: reviews.items === undefined ? [] : list(reviews.items, "testimonials.items", review, 1, 6),
    },
    finale: finale && {
      badge: optional(finale, "badge", "finale", 40),
      line1: read(finale.line1, "finale.line1", 60),
      line2: optional(finale, "line2", "finale", 40),
      highlight: optional(finale, "highlight", "finale", 40),
    },
    footer: { tagline: optional(footer, "tagline", "footer", 160), bigName: optional(footer, "bigName", "footer", 30) },
  };
}
