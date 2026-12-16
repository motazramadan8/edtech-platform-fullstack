/**
 * Landing copy (Arabic). Every line comes from this client's existing landing text
 * (clients/captain-english/i18n/ar.json, landing.*) — nothing here is new marketing claims.
 * Kept in one place so the client can review/replace text without touching layout.
 */

export const PORTRAIT_WEBP = "/awaad.webp";
export const PORTRAIT_PNG = "/awaad.png";
export const ICONMARK = "/logos/iconmark.png";

/** Primary conversion target for every "register" button. */
export const BOOK_HREF = "/register";
export const CTA_LABEL = "سجّل مجاناً الآن";

export const HERO = {
  lead: "منصة متكاملة لطلاب الثانوية العامة في مصر — فيديوهات، تمارين تفاعلية، واختبارات.",
  line1: "رحلتك مع الإنجليزي",
  line2: "تبدأ من هنا.",
  words: ["استوعب المنهج", "وفّر في الوقت", "احصل على الدرجة النهائية"],
};

/** landing.why r1 / r3 / r4 — the three shown in the hero. */
export const PILLARS = [
  { n: "01", title: "شرح بسيط ومفهوم", body: "شرح واضح ومبسط يصل لكل طالب بطريقة سهلة ومفهومة — بدون تعقيد وبدون حشو" },
  { n: "02", title: "فيديوهات برسومات توضيحية", body: "فيديوهات تعليمية احترافية مع رسومات توضيحية تساعدك على الفهم السريع وتثبيت المعلومة" },
  { n: "03", title: "تمارين تفاعلية + اختبارات مستمرة", body: "أسئلة تفاعلية بعد كل درس واختبارات دورية لمتابعة تقدمك وضمان استيعابك للمنهج كاملاً" },
  { n: "04", title: "مرونة كاملة في المذاكرة", body: "ذاكر في أي وقت ومن أي مكان على حسب جدولك الخاص — المنصة دايماً معاك" },
  { n: "05", title: "محتوى متكامل ومحدّث", body: "منهج الثانوية العامة كاملاً منظماً بشكل احترافي ومحدّث باستمرار ليواكب أي تغييرات وزارية" },
] as const;

export const HERO_PILLARS = [
  { ...PILLARS[0], n: "01" },
  { ...PILLARS[2], n: "02" },
  { ...PILLARS[3], n: "03" },
] as const;

/** landing.lecture — what every lesson contains. */
export const LESSON_ITEMS = ["فيديو شرح", "ملف PDF (ملخص منظم للدرس)", "اختبار على الدرس", "حل الأسئلة (حل نموذجي كامل)"] as const;

/** landing.grades */
export const GRADES = [
  { title: "الصف الأول الثانوي", body: "الأساس — ابني قاعدتك اللغوية الصح من البداية", cta: "اشترك الآن" },
  { title: "الصف الثاني الثانوي", body: "الوسط — تعمّق في المهارات وجهّز نفسك للثانوية", cta: "اشترك الآن" },
  { title: "الصف الثالث الثانوي", body: "القمة — ركّز على الامتحانات وحقق الـ 60/60", cta: "اشترك الآن" },
  { title: "للكبار", body: "في أي عمر ومن أي مستوى — الإنجليزي مش بس للمدارس", cta: "ابدأ تعلّمك الآن" },
] as const;

export const NAV_LINKS = [
  { label: "ليه تختار المنصة", href: "#learn" },
  { label: "كل درس فيه كل حاجة", href: "#chapter" },
  { label: "الصفوف الدراسية", href: "#grades" },
] as const;

export const MARQUEE_WORDS = ["استوعب المنهج", "وفّر في الوقت", "الدرجة النهائية", "فيديوهات", "تمارين تفاعلية", "اختبارات"];
