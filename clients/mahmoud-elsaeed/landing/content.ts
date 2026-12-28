/** Landing copy. Kept in one place so the client can review/replace text without touching layout. */

export const PORTRAIT = "/mahmoud.webp";

/** Primary conversion target for every "Book a free…" button. */
export const BOOK_HREF = "/register";

export const PILLARS = [
  {
    n: "01",
    title: "Grammar Mastery",
    body: "Clear rules, real examples and smart practice — so grammar stops being a guessing game.",
  },
  {
    n: "02",
    title: "Speaking Confidence",
    body: "Guided conversation, pronunciation drills and feedback until you speak without hesitating.",
  },
  {
    n: "03",
    title: "Exam Success",
    body: "Focused exam strategy, past-paper training and progress tracking to hit the grade you need.",
  },
] as const;

export const OUTCOMES = ["Improve your speaking", "Ace your exams", "Achieve your goals"] as const;

/**
 * Reviews of real students, with their consent. Empty until the client sends them: the section and its menu entry stay
 * hidden, because the design mock-up's names, quotes and 4.9 rating were invented and must not be shown as real.
 */
interface Testimonial { quote: string; name: string; role: string }
export const FEATURED_TESTIMONIAL: Testimonial | null = null as Testimonial | null;
/** Only a measured figure, with where it comes from. */
export const RATING: { value: string; label: string } | null = null as { value: string; label: string } | null;
export const TESTIMONIALS: readonly Testimonial[] = [];

export const NAV_LINKS = [
  { label: "What you’ll learn", href: "#learn" },
  { label: "Your next chapter", href: "#chapter" },
  ...(FEATURED_TESTIMONIAL ? [{ label: "Testimonials", href: "#testimonials" }] : []),
];
