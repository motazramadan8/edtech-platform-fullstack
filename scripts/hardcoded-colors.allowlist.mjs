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

  // ── Staff app (dashboard/src) ──────────────────────────────────────────────────────────────────
  // Frozen when the guard was extended to the staff app. Most are the current (v1) screens, styled for one dark
  // navy look; the redesigned v2 screens use the ui-* tokens and need no entry. Delete entries as v1 is removed.
  { path: "dashboard/src/components/layout/AppLayout.tsx", max: { literal: 3 }, why: "current (v1) shell, drawn when staff_ui_v2 is off: page background and loading line (also the loading line before the UI version is known)" },
  { path: "dashboard/src/components/layout/Sidebar.tsx", max: { literal: 24 }, why: "current (v1) sidebar, drawn when staff_ui_v2 is off: navy gradient, gold accent, text and hover colours" },
  { path: "dashboard/src/components/layout/TopBar.tsx", max: { literal: 22 }, why: "current (v1) page header, drawn when staff_ui_v2 is off: navy background, borders, text, gold dot and avatar gradient" },
  { path: "dashboard/src/components/RequireArea.tsx", max: { literal: 3 }, why: "current (v1) no-access card, drawn when staff_ui_v2 is off: lock icon and two text colours (the v2 branch uses ui-* tokens)" },
  { path: "dashboard/src/components/SuspendedBanner.tsx", max: { literal: 7 }, why: "the look=\"v1\" banner and its WhatsApp link: amber warning on the dark page (the v2 look uses ui-* tokens)" },
  { path: "dashboard/src/components/charts/chartTheme.ts", max: { literal: 23 }, why: "current (v1) chart palette, grid, axis and tooltip, drawn when staff_ui_v2 is off; series steps validated on the navy surface (one hit is that note in the header comment); v2 charts use tokens" },
  { path: "dashboard/src/components/charts/charts.tsx", max: { literal: 7 }, why: "current (v1) charts, drawn when staff_ui_v2 is off: delta green/red, dot and bar outlines in the navy surface colour, gold reference line (one hit is in the header comment)" },
  { path: "dashboard/src/components/lib/ConfirmDialog.tsx", max: { literal: 6 }, why: "shared confirm prompt: black scrim, translucent danger/blue tints, and #FCA5A5 only as the fallback of --legacy-bad-ink (tokens in v2)" },
  { path: "dashboard/src/components/lib/Dropzone.tsx", max: { literal: 5 }, why: "shared file drop area: translucent error/hover tints, and #FCA5A5 only as the fallback of --legacy-bad-ink (tokens in v2)" },
  { path: "dashboard/src/components/lib/ui.tsx", max: { literal: 4 }, why: "shared v1 Modal and ErrorBox: black scrim, translucent red border, and fallbacks of --legacy-bad-ink / --legacy-bad-tint (tokens in v2)" },
  { path: "dashboard/src/components/lib/Pagination.tsx", max: { literal: 3 }, why: "current (v1) pagination bar, drawn when staff_ui_v2 is off: divider and muted text" },
  { path: "dashboard/src/components/staff/PermissionMatrix.tsx", max: { literal: 4 }, why: "current (v1) permission matrix (Staff page), drawn when staff_ui_v2 is off: blue checkbox accent and faint row tints" },
  { path: "dashboard/src/components/ui/button.tsx", max: { literal: 21 }, why: "v1 dark-navy UI primitive (Captain blue/gold button variants), used only by the v1 Courses page and the legacy course editor" },
  { path: "dashboard/src/components/ui/input.tsx", max: { literal: 7 }, why: "v1 dark-navy UI primitive (field, label and focus colours), used only by the v1 Courses page and the legacy course editor" },
  { path: "dashboard/src/components/ui/textarea.tsx", max: { literal: 7 }, why: "v1 dark-navy UI primitive (field, label and focus colours), used only by the v1 Courses page and the legacy course editor" },
  { path: "dashboard/src/components/ui/badge.tsx", max: { literal: 8 }, why: "v1 dark-navy UI primitive (blue, outline and gold variants), used only by the v1 Courses page and the legacy course editor" },
  { path: "dashboard/src/components/ui/card.tsx", max: { literal: 4 }, why: "v1 dark-navy UI primitive (card surface, border and title), used only by the v1 Courses page" },
  { path: "dashboard/src/components/ui/dialog.tsx", max: { literal: 1, "tailwind-hue": 3 }, why: "v1 dark-navy UI primitive (near-black panel with zinc title and close button, off the navy palette), used only by the v1 Courses page" },
  { path: "dashboard/src/components/ui/select.tsx", max: { literal: 7 }, why: "v1 dark-navy UI primitive (field, label and focus colours), used only by the legacy course editor" },
  { path: "dashboard/src/components/ui/label.tsx", max: { literal: 1 }, why: "v1 dark-navy UI primitive (muted label text), used only by the legacy course editor" },
  { path: "dashboard/src/components/ui/scroll-area.tsx", max: { literal: 1 }, why: "v1 dark-navy UI primitive (scrollbar thumb), used only by the legacy course editor" },
  { path: "dashboard/src/components/ui/separator.tsx", max: { literal: 1 }, why: "v1 dark-navy UI primitive (divider line), used only by the legacy course editor" },
  { path: "dashboard/src/components/ui/switch.tsx", max: { literal: 3 }, why: "v1 dark-navy UI primitive (on/off track and focus ring), used only by the legacy course editor" },
  { path: "dashboard/src/components/ui/tabs.tsx", max: { literal: 7 }, why: "v1 dark-navy UI primitive (tab strip and active tab), used only by the legacy course editor" },
  { path: "dashboard/src/components/ui/tooltip.tsx", max: { literal: 3 }, why: "v1 dark-navy UI primitive (tooltip surface and text); nothing imports it today" },
  { path: "dashboard/src/index.css", max: { literal: 36 }, why: "v1 staff classes (.nav-item, .ce-*, .btn-*, .badge-*, .icon-*): translucent brand and status tints, glows and light status inks on navy (.staff-legacy-bridge re-colours some in v2)" },
  { path: "dashboard/src/styles/staff-tokens.css", max: { literal: 2 }, why: "not a colour in use: both hex values are quoted in the comment explaining the --ui-bad override (contrast figures)" },
  { path: "dashboard/src/pages/auth/LoginPage.tsx", max: { literal: 60 }, why: "current (v1) staff sign-in page, drawn when staff_ui_v2 is off: fixed navy/blue/gold art direction from before white-labelling (v2/LoginV2.tsx uses the brand tokens)" },
  { path: "dashboard/src/pages/behavior/BehaviorPage.tsx", max: { literal: 14 }, why: "current (v1) Behaviour page, drawn when staff_ui_v2 is off: event-type colours, gold monitoring notice, tab gradient" },
  { path: "dashboard/src/pages/courses/CourseBuilderPage.tsx", max: { literal: 8 }, why: "current (v1) course builder, drawn when staff_ui_v2 is off: success green, warning/error inks (partly --legacy-* fallbacks) and faint tints" },
  { path: "dashboard/src/pages/courses/CourseEditorPage.tsx", max: { literal: 217 }, why: "legacy course editor (/courses/:id/legacy), not redesigned: dark navy Tailwind arbitrary values; kept dark in v2 by LegacySurface" },
  { path: "dashboard/src/pages/courses/CoursesPage.tsx", max: { literal: 41 }, why: "current (v1) Courses list and its dialogs, drawn when staff_ui_v2 is off: dark navy Tailwind arbitrary values and a card hover shadow" },
  { path: "dashboard/src/pages/assessments/AssessmentEditorPage.tsx", max: { literal: 1 }, why: "amber attempts warning: the literal is only the fallback of --legacy-warn-ink" },
  { path: "dashboard/src/pages/library/LibraryPage.tsx", max: { literal: 1 }, why: "amber warning text: the literal is only the fallback of --legacy-warn-ink" },
  { path: "dashboard/src/pages/questions/QuestionBankPage.tsx", max: { literal: 1 }, why: "amber used-in warning: the literal is only the fallback of --legacy-warn-ink" },
  { path: "dashboard/src/pages/exams/ExamReviewStudentsPage.tsx", max: { literal: 7 }, why: "current (v1) exam review list, drawn when staff_ui_v2 is off: active-filter and avatar gradients, load-error red" },
  { path: "dashboard/src/pages/exams/ExamsPage.tsx", max: { literal: 81 }, why: "current (v1) exams management page and drawer, drawn when staff_ui_v2 is off: navy surfaces, text, question-type and status colours" },
  { path: "dashboard/src/pages/exams/StudentExamReviewPage.tsx", max: { literal: 10 }, why: "current (v1) student exam review, drawn when staff_ui_v2 is off: right/wrong tints and inks, needs-review gold border, sticky bar shadow" },
  { path: "dashboard/src/pages/orders/OrdersPage.tsx", max: { literal: 34 }, why: "current (v1) Orders page, drawn when staff_ui_v2 is off: order-status colours, navy cards and text" },
  { path: "dashboard/src/pages/orders/ProofPanel.tsx", max: { literal: 2 }, why: "current (v1) payment-proof panel, drawn when staff_ui_v2 is off: black badge over the proof image and rejection-reason red" },
  { path: "dashboard/src/pages/overview/OverviewPage.tsx", max: { literal: 16 }, why: "current (v1) home page, drawn when staff_ui_v2 is off: feed, alert and status icon colours" },
  { path: "dashboard/src/pages/overview/v2/HeaderSearch.tsx", max: { literal: 2 }, why: "false positive, no colour: both hits are the PR reference \"#132\" in comments" },
  { path: "dashboard/src/pages/reports/AtRiskTab.tsx", max: { literal: 1 }, why: "current (v1) At-risk report, drawn when staff_ui_v2 is off: red violations count" },
  { path: "dashboard/src/pages/reports/CoursesTab.tsx", max: { literal: 1 }, why: "current (v1) Courses report, drawn when staff_ui_v2 is off: amber biggest-drop note" },
  { path: "dashboard/src/pages/reports/IntegrityTab.tsx", max: { literal: 1 }, why: "current (v1) Integrity report, drawn when staff_ui_v2 is off: red violation totals" },
  { path: "dashboard/src/pages/reports/ReportsPage.tsx", max: { literal: 2 }, why: "current (v1) Reports page, drawn when staff_ui_v2 is off: active date-range gradient" },
  { path: "dashboard/src/pages/settings/SettingsPage.tsx", max: { literal: 9 }, why: "current (v1) Settings page, drawn when staff_ui_v2 is off: one icon colour per list, active/delete inks" },
  { path: "dashboard/src/pages/staff/StaffPage.tsx", max: { literal: 17 }, why: "current (v1) Staff page, drawn when staff_ui_v2 is off: notices, avatar gradients (gold = superuser), checkbox accents, success/warning inks" },
  { path: "dashboard/src/pages/students/StudentActions.tsx", max: { literal: 10 }, why: "current (v1) student actions (v1 profile), drawn when staff_ui_v2 is off: WhatsApp/success green, suspension and warning boxes, red delete" },
  { path: "dashboard/src/pages/students/StudentProfilePage.tsx", max: { literal: 6 }, why: "current (v1) student profile, drawn when staff_ui_v2 is off: wrong/right answer inks and avatar gradient" },
  { path: "dashboard/src/pages/students/StudentsPage.tsx", max: { literal: 59 }, why: "current (v1) Students page and drawer, drawn when staff_ui_v2 is off: navy surfaces, text, section icon colours, field errors" },
  { path: "dashboard/src/pages/studio/PreviewQuestion.tsx", max: { literal: 3 }, why: "checkpoint preview in both studio versions, drawn over the video player: translucent correct/pending/wrong tints" },
  { path: "dashboard/src/pages/studio/StudioPlayer.tsx", max: { literal: 5 }, why: "video player in both studio versions: neutral black frame, scrims over the video and a white progress track; not a brand colour" },
  { path: "dashboard/src/pages/studio/Timeline.tsx", max: { literal: 4 }, why: "current (v1) studio timeline, drawn when staff_ui_v2 is off: translucent chapter bands, playhead shadow and a fallback behind --navy-800" },
  { path: "frontend/src/components/video/vstreamEngine.ts", max: { literal: 4 }, why: "black and white as contrast references: the brand colour is measured against VStream's dark bar and its white icons, nothing is painted with them" },
  { path: "dashboard/src/pages/studio/vstreamPreview.ts", max: { literal: 4 }, why: "the same contrast references for the studio preview" },
];
