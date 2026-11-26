/** Landing copy. Kept in one place so the client can review/replace text without touching layout. */

export const PORTRAIT = "/clients/mahmoud-elsaeed/mahmoud.webp";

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
 * TODO(client): these are the placeholder testimonials from the design mock-up.
 * Replace with real, consented student reviews before going live.
 */
export const FEATURED_TESTIMONIAL = {
  quote: "Mahmoud’s method is clear, engaging, and truly effective. I finally feel confident speaking!",
  name: "Sara Ahmed",
  role: "Student, Cairo",
};

export const RATING = { value: "4.9", label: "Student satisfaction" };

export const TESTIMONIALS = [
  { quote: "A fantastic teacher! His explanations are simple and precise.", name: "Mohamed Hassan", role: "Student" },
  { quote: "I improved my speaking skills significantly.", name: "Nour El-Din", role: "Student" },
  { quote: "Finally, English is easier than I thought!", name: "Rana Ali", role: "Student" },
] as const;

export const NAV_LINKS = [
  { label: "What you’ll learn", href: "#learn" },
  { label: "Your next chapter", href: "#chapter" },
  { label: "Testimonials", href: "#testimonials" },
] as const;
