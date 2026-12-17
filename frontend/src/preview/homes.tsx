import type { ReactNode } from "react";
import {
  Activity, BookOpen, ClipboardList, Clock3, GraduationCap, LayoutDashboard, Play,
  ShoppingBag, Users, WalletCards,
} from "lucide-react";
import { Button, Card, Chip, ListRow, PageHeader, ProgressBar, StatTile } from "@/components/kit";
import { displayName, type BrandConfig } from "../../../clients/brand.types";

const iconClass = "size-5";

function chooseLanguage(brand: BrandConfig) {
  return (en: string, ar: string) => brand.meta.lang === "ar" ? ar : en;
}

function BrandMark({ brand }: { brand: BrandConfig }) {
  const logo = brand.assets.iconmark || brand.assets.logoDark;
  const label = brand.meta.lang === "ar" ? brand.legalName : displayName(brand);
  return (
    <div className="flex min-w-0 items-center gap-3">
      {logo && <img src={logo} alt="" className="size-9 shrink-0 object-contain" />}
      <span dir="auto" className="min-w-0 wrap-anywhere font-ui-display leading-tight font-semibold">{label}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-ui-display text-xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function StudentHome({ brand }: { brand: BrandConfig }) {
  const t = chooseLanguage(brand);
  return (
    <>
      <header className="border-b border-ui-line bg-ui-card">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3.5 sm:px-8">
          <BrandMark brand={brand} />
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ui-tint-primary text-sm font-semibold text-ui-primary-ink" aria-label={t("Maya Hassan", "مايا حسن")}>
            {t("MH", "مح")}
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-7 px-5 py-7 sm:px-8 sm:py-10">
        <PageHeader title={t("Welcome back, Maya!", "أهلًا بعودتك يا مايا!")}
          meta={t("Pick up where you left off and see what’s coming next.", "تابعي من حيث توقفتِ واطّلعي على مهامك القادمة.")} />
        <div className="grid items-start gap-7 lg:grid-cols-[1.6fr_1fr]">
          <div className="space-y-5">
            <Section title={t("Continue learning", "واصلي التعلّم")}>
              <Card variant="hero" className="p-5 sm:p-7">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <span className="text-sm font-medium opacity-85">{t("English Essentials · Unit 3", "أساسيات الإنجليزية · الوحدة ٣")}</span>
                    <h3 className="mt-2 font-ui-display text-2xl font-semibold">{t("Talking about routines", "التحدّث عن الروتين اليومي")}</h3>
                    <p className="mt-1 text-sm opacity-85">{t("Lesson 4 of 6 · 18 min", "الدرس ٤ من ٦ · ١٨ دقيقة")}</p>
                  </div>
                  <BookOpen className="hidden size-12 shrink-0 opacity-60 sm:block" aria-hidden="true" />
                </div>
                <div className="mt-6 rounded-2xl bg-ui-card p-4 text-ui-ink">
                  <div className="mb-2 flex justify-between gap-3 text-sm font-medium">
                    <span>{t("Lesson progress", "تقدّم الدرس")}</span><span>{t("65%", "٦٥٪")}</span>
                  </div>
                  <ProgressBar value={65} label={t("Lesson progress", "تقدّم الدرس")} tone="accent" />
                </div>
                <Button variant="accent" className="mt-5"><Play className="size-4" aria-hidden="true" />{t("Resume lesson", "متابعة الدرس")}</Button>
              </Card>
            </Section>
            <div className="grid gap-2 min-[360px]:grid-cols-3 max-sm:[&>div]:flex-col max-sm:[&>div]:gap-2 max-sm:[&>div]:p-2 max-sm:[&>div]:text-center sm:gap-4">
              <StatTile icon={<BookOpen className={iconClass} aria-hidden="true" />} value={t("12", "١٢")} label={t("Lessons done", "دروس مكتملة")} />
              <StatTile icon={<Clock3 className={iconClass} aria-hidden="true" />} tone="accent" value={t("4.5 h", "٤٫٥ س")} label={t("Study time", "وقت الدراسة")} />
              <StatTile icon={<ClipboardList className={iconClass} aria-hidden="true" />} tone="good" value={t("86%", "٨٦٪")} label={t("Quiz average", "متوسط الاختبارات")} />
            </div>
          </div>
          <Section title={t("To-do list", "المهام القادمة")}>
            <ListRow icon={<ClipboardList className={iconClass} aria-hidden="true" />} title={t("Unit 3 practice quiz", "اختبار تدريبي للوحدة ٣")}
              subtitle={t("English Essentials", "أساسيات الإنجليزية")} trailing={<Chip tone="warn">{t("Today", "اليوم")}</Chip>} />
            <ListRow icon={<BookOpen className={iconClass} aria-hidden="true" />} tone="accent" title={t("Review vocabulary", "مراجعة المفردات")}
              subtitle={t("15 flashcards", "١٥ بطاقة")} trailing={<Chip>{t("Tomorrow", "غدًا")}</Chip>} />
            <ListRow icon={<GraduationCap className={iconClass} aria-hidden="true" />} title={t("Weekly speaking exercise", "تمرين المحادثة الأسبوعي")}
              subtitle={t("Speaking Skills", "مهارات المحادثة")} trailing={<Chip tone="neutral">{t("Friday", "الجمعة")}</Chip>} />
          </Section>
        </div>
      </main>
    </>
  );
}

export function StaffHome({ brand }: { brand: BrandConfig }) {
  const t = chooseLanguage(brand);
  const format = new Intl.NumberFormat(brand.meta.lang, { maximumFractionDigits: 0 });
  const money = (amount: number) => `${format.format(amount)} ${t(brand.currency.code, brand.currency.symbolAr)}`;
  const orders = [
    { name: t("Maya Hassan", "مايا حسن"), course: t("English Essentials", "أساسيات الإنجليزية"), amount: 650, paid: true },
    { name: t("Omar Ali", "عمر علي"), course: t("Speaking Skills", "مهارات المحادثة"), amount: 420, paid: true },
    { name: t("Lina Samir", "لينا سمير"), course: t("Exam Preparation", "التحضير للاختبار"), amount: 780, paid: false },
  ];

  return (
    <div className="md:grid md:grid-cols-[14rem_1fr]">
      <aside className="border-b border-ui-line bg-ui-card px-5 py-4 md:border-e md:border-b-0 md:px-5 md:py-7">
        <BrandMark brand={brand} />
        <div className="mt-8 hidden items-center gap-2.5 rounded-xl bg-ui-tint-primary px-3 py-2.5 text-sm font-semibold text-ui-primary-ink md:flex">
          <LayoutDashboard className="size-4" aria-hidden="true" />{t("Overview", "نظرة عامة")}
        </div>
      </aside>
      <main className="mx-auto w-full max-w-6xl space-y-7 px-5 py-7 sm:px-8 md:py-10 lg:px-10">
        <PageHeader title={t("Staff overview", "نظرة عامة لفريق العمل")}
          meta={t("Monitor student activity and recent sales.", "تابع نشاط الطلاب والمبيعات الأخيرة.")} />
        <div className="grid gap-3 sm:grid-cols-3 sm:gap-4">
          <StatTile icon={<Users className={iconClass} aria-hidden="true" />} value={format.format(1284)} label={t("Students", "الطلاب")} />
          <StatTile icon={<Activity className={iconClass} aria-hidden="true" />} tone="good" value={format.format(137)} label={t("Active today", "نشطون اليوم")} />
          <StatTile icon={<WalletCards className={iconClass} aria-hidden="true" />} tone="accent" value={money(28650)} label={t("Sales this month", "مبيعات هذا الشهر")} />
        </div>
        <Section title={t("Recent orders", "الطلبات الأخيرة")}>
          {orders.map(({ name, course, amount, paid }) => (
            <ListRow key={name} icon={<ShoppingBag className={iconClass} aria-hidden="true" />} title={name} subtitle={course}
              trailing={
                <div className="flex shrink-0 items-center gap-2 sm:gap-5">
                  <b className="text-sm">{money(amount)}</b>
                  <Chip tone={paid ? "good" : "warn"}>{paid ? t("Paid", "مدفوع") : t("Pending", "قيد الانتظار")}</Chip>
                </div>
              } />
          ))}
        </Section>
      </main>
    </div>
  );
}
