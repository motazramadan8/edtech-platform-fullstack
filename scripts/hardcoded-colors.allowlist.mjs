/**
 * Frozen exceptions for scripts/check-hardcoded-colors.mjs. Counts are MAXIMUMS per file and rule:
 * a file may go below them (please lower the number when you clean up), never above.
 * `max: "*"` = the whole path is exempt. Every entry needs a `why`.
 *
 * "captain-class" entries: existing uses of the Captain-named palette classes (chosen-blue, maya,
 * concrete-white). They are brand-overridable variables since fix/brand-theming (colors.theme.palette /
 * .light / .dark), so they render in each client's colours; renaming them to neutral names is a later,
 * cosmetic task (docs/REPO_MIGRATION.md, Known gaps). New code should use the semantic tokens instead
 * (bg-background, bg-card, text-foreground, bg-sidebar, border-input-border, …).
 */
const LEGACY_CLASS_NAMES = "Captain-named palette classes, brand-overridable since fix/brand-theming; rename later (cosmetic)";

export const ALLOWLIST = [
  // ── Captain English landing (client-specific marketing page, not part of the app) ──────────────
  { path: "frontend/src/components/landing/", max: "*", why: "Captain English landing: its own art direction; belongs to that client" },
  { path: "frontend/src/components/reactbits/", max: "*", why: "Visual effects used only by the Captain English landing" },
  { path: "frontend/src/pages/landing/", max: "*", why: "Captain English landing page" },

  // ── Neutral literals ───────────────────────────────────────────────────────────────────────────
  { path: "frontend/src/components/video/Watermark.tsx", max: { literal: 4 }, why: "Neutral black text shadows/scrim so the watermark stays legible over any video frame; not a brand colour" },

  // ── index.css selectors ────────────────────────────────────────────────────────────────────────
  { path: "frontend/src/index.css", max: { "captain-class": 13 }, why: ".gold-adaptive selectors that match the legacy class names (.bg-chosen-blue, .text-maya/NN, …); colours themselves are variables" },

  // ── Legacy class names in app code (see header) ────────────────────────────────────────────────
  { path: "frontend/src/components/auth/FileField.tsx", max: { "captain-class": 1 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/auth/FormField.tsx", max: { "captain-class": 1 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/auth/NationalityField.tsx", max: { "captain-class": 2 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/auth/PasswordField.tsx", max: { "captain-class": 2 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/auth/StepIndicator.tsx", max: { "captain-class": 7 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/auth/UserTypeTabs.tsx", max: { "captain-class": 4 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/auth/steps/AccountStep.tsx", max: { "captain-class": 2 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/auth/steps/EducationTypeStep.tsx", max: { "captain-class": 1 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/auth/steps/GeneralAcademicStep.tsx", max: { "captain-class": 2 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/dashboard/CourseCard.tsx", max: { "captain-class": 6 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/dashboard/DashboardHeader.tsx", max: { "captain-class": 2 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/dashboard/DashboardSidebar.tsx", max: { "captain-class": 7 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/dashboard/PurchasePanel.tsx", max: { "captain-class": 3 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/ui/alert.tsx", max: { "captain-class": 2 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/ui/button.tsx", max: { "captain-class": 2 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/ui/input.tsx", max: { "captain-class": 1 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/ui/label.tsx", max: { "captain-class": 1 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/ui/select.tsx", max: { "captain-class": 4 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/components/video/ProtectedPlayer.tsx", max: { "captain-class": 2 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/auth/Login.tsx", max: { "captain-class": 4 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/auth/PendingApproval.tsx", max: { "captain-class": 6 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/auth/Register.tsx", max: { "captain-class": 4 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/dashboard/AssessmentPage.tsx", max: { "captain-class": 6 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/dashboard/CartPage.tsx", max: { "captain-class": 2 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/dashboard/CheckoutPage.tsx", max: { "captain-class": 4 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/dashboard/CourseDetail.tsx", max: { "captain-class": 13 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/dashboard/Dashboard.tsx", max: { "captain-class": 2 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/dashboard/DocumentPage.tsx", max: { "captain-class": 1 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/dashboard/ModuleDetail.tsx", max: { "captain-class": 11 }, why: LEGACY_CLASS_NAMES },
  { path: "frontend/src/pages/dashboard/ParentDashboard.tsx", max: { "captain-class": 6 }, why: LEGACY_CLASS_NAMES },
];
