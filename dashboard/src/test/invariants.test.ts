/**
 * Staff-dashboard redesign invariants (docs/design/redesign.md §4.5, §4.6): every route with its guards, every
 * feature / flag / area check as (file, check, key), and the studio's own gate. A redesign PR that changes a list
 * must say so in its description; only additions are allowed, except in the cleanup PR.
 */
import { describe, expect, it } from "vitest";
import studentTokens from "../../../frontend/src/styles/tokens.css?raw";

// Every source file of the app, as text (Vite's glob: no Node APIs needed in this app's type-check).
const SOURCES = Object.fromEntries(
  Object.entries(import.meta.glob(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}", "!../**/*.gen.ts"], {
    query: "?raw", import: "default", eager: true,
  }) as Record<string, string>).map(([k, v]) => [k.replace(/^\.\.\//, ""), v]),
);
const STAFF_TOKENS = Object.values(import.meta.glob("../styles/tokens.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>)[0];
const read = (rel: string) => {
  if (!(rel in SOURCES)) throw new Error(`no source ${rel}`);
  return SOURCES[rel];
};
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("staff routes and guards (router/index.tsx)", () => {
  const source = stripComments(read("router/index.tsx"));

  it("every child route keeps its path and guards", () => {
    const rows = [...source.matchAll(/\{\s*(?:path:\s*"([^"]+)"|index:\s*true),\s*element:\s*(.+?)\s*\},?\s*$/gm)].map(([, p, el]) => {
      const tags = [...el.matchAll(/<([A-Z][A-Za-z]*)((?:\s+[a-z]+(?:="[^"]*")?)*)\s*\/?>/g)].map(([, t, props]) => (t + props).trim());
      return `${p ?? "(index)"}: ${tags.join(" > ")}`;
    });
    expect(rows).toEqual([
      "/login: LoginPage",
      "(index): OverviewPage",
      'courses: RequireArea area="courses" > CoursesPage',
      'courses/:courseId: RequireArea area="courses" > CourseBuilderPage',
      'courses/:courseId/legacy: RequireArea area="courses" > CourseEditorPage',
      'library: RequireArea area="library" > LibraryPage',
      "studio/lectures/:lectureId: StudioRoute",
      'question-bank: RequireArea area="questionBank" > QuestionBankPage',
      // pronunciation_reference (off by default): the page itself leads back to the bank while the flag is off
      'question-bank/speaking/:questionId: FeatureRoute feature="ai_speaking" > RequireArea area="questionBank" > SpeakingQuestionPage',
      'assessments/:assessmentId: FeatureRoute feature="exams" > RequireArea area="library" > AssessmentEditorPage',
      'exams: FeatureRoute feature="exams" > RequireArea area="exams" > ExamsHome',
      'exams/review: FeatureRoute feature="exams" > RequireArea area="examReview" > ExamReviewStudentsPage',
      'exams/review/:userId: FeatureRoute feature="exams" > RequireArea area="examReview" > StudentExamReviewPage',
      'exams/review/:userId/speaking/:recordId: FeatureRoute feature="ai_speaking" > RequireArea area="examReview" > SpeakingReviewPage',
      'exams/manage: FeatureRoute feature="exams" > RequireArea area="examManage" > ExamsPage',
      'speaking: FeatureRoute feature="ai_speaking" > RequireArea area="speaking" > AiMinutesPage',
      'students: RequireArea area="students" > StudentsPage',
      'students/:userId/profile: RequireArea area="studentProfile" > StudentProfilePage',
      'orders: FeatureRoute feature="online_sales" > RequireArea area="orders" > OrdersPage',
      'staff: RequireArea area="staff" > StaffPage',
      'reports: RequireArea area="reports" > ReportsPage',
      'behavior: FeatureRoute feature="student_tracking" > FlagRoute flag="behavior_tracking" > RequireArea area="behavior" > BehaviorPage',
      'settings: RequireArea area="settings" > SettingsPage',
      '*: Navigate to="/" replace',
    ]);
  });

  it("the signed-in area stays behind AuthGuard, with the switch above the shell", () => {
    // `source` has its comments removed: a commented-out guard cannot satisfy this.
    expect(source).toMatch(/<AuthGuard>\s*<StaffUiVersionProvider>\s*<AppLayout \/>\s*<\/StaffUiVersionProvider>\s*<\/AuthGuard>/);
    expect(source).toContain('path: "/login"');
  });

  it("the studio route keeps the lecture_studio feature and the library area", () => {
    expect(stripComments(read("pages/studio/LazyLectureStudio.tsx"))).toContain(
      '<FeatureRoute feature="lecture_studio"><RequireArea area="library"><LazyLectureStudio /></RequireArea></FeatureRoute>',
    );
  });
});

describe("feature, flag and area checks, per file", () => {
  // menu entries count too: a nav item's feature field (flags PR 5)
  const CHECK = /\b(useFlag|useFeature|useFeatureState|useModuleState|useModuleOn|isFeatureEnabled|useCanOpenStudio)\(\s*(?:['"]([a-z_0-9]+)['"])?|<(FeatureGate|FeatureRoute|FlagRoute|RequireArea)\s+(?:feature|flag|area)=["']([A-Za-z_0-9]+)["']|\bfeature:\s*['"]([a-z_0-9]+)['"]/g;

  it('every check keeps its key, its place and its count (" ×N" when a file has it N > 1 times)', () => {
    const found = new Map<string, number>();
    for (const [file, code] of Object.entries(SOURCES)) {
      for (const m of stripComments(code).matchAll(CHECK)) {
        const [kind, key] = m[1] ? [m[1], m[2] ?? "-"] : m[3] ? [m[3], m[4]] : ["menu", m[5]];
        const id = `${file} ${kind} ${key}`;
        found.set(id, (found.get(id) ?? 0) + 1);
      }
    }
    expect([...found].map(([id, n]) => (n > 1 ? `${id} ×${n}` : id)).sort()).toEqual([
      "components/FeatureGate.tsx useFeature -",
      "components/FeatureRoute.tsx useFeatureState -",
      "components/FlagRoute.tsx useFlag -",
      // flags PR 5: the question bank and exams menu entries follow the exams key
      "components/layout/Sidebar.tsx menu exams",
      // flags PR 6: the Orders menu entry follows the online_sales key
      "components/layout/Sidebar.tsx menu online_sales",
      // flags PR 7: the Behaviour menu entry follows the student_tracking key (and keeps its behavior_tracking flag)
      "components/layout/Sidebar.tsx menu student_tracking",
      // ai_speaking (AI Speaking Reviewer, off by default): its menu entry, the one check behind the question type and the
      // links to its pages (pages/speaking/useSpeakingEnabled.ts), and its two routes
      "components/layout/v2/nav.ts menu ai_speaking",
      "components/layout/v2/nav.ts menu exams",
      "components/layout/v2/nav.ts menu online_sales",
      "components/layout/v2/nav.ts menu student_tracking",
      "lib/features.ts useFeature -",
      "lib/features.ts useFeatureState - ×3",
      "lib/features.ts useModuleOn -",
      "lib/features.ts useModuleState - ×2",
      "lib/flags.ts useFlag -",
      "pages/courses/CourseBuilderPage.tsx useCanOpenStudio -",
      "pages/courses/v2/Inspector.tsx useCanOpenStudio -",
      "pages/library/LibraryPage.tsx FeatureGate lecture_studio ×2",
      "pages/library/LibraryPage.tsx useCanOpenStudio -",
      // staff_ui_v2 library: the same studio gates as LibraryPage (added with the library redesign)
      "pages/library/v2/LibraryV2.tsx FeatureGate lecture_studio ×2",
      // flags PR 5, aligned (QUESTIONS flags PR 7 #5): an OFF module leaves no trace, so the at-risk grade column, the
      // courses exam columns and the profile's exams tab, tiles, card and review link follow the exams key
      "pages/reports/AtRiskTab.tsx useFeatureState exams",
      // flags PR 7, same rule: the violations, watch-hour and video columns follow the student_tracking module
      "pages/reports/AtRiskTab.tsx useModuleState student_tracking",
      "pages/reports/CoursesTab.tsx useFeatureState exams",
      "pages/reports/CoursesTab.tsx useModuleState student_tracking ×2",
      "pages/reports/useReports.ts useFeature exams",
      // flags PR 7: the integrity report tab and the profile's activity tab follow the student_tracking module: its
      // key and its behavior_tracking sub-switch flag (§2.3, useModuleOn / useModuleState)
      "pages/reports/useReports.ts useModuleOn student_tracking",
      "pages/reports/v2/ReportTabsV2.tsx useFeatureState exams ×2",
      "pages/reports/v2/ReportTabsV2.tsx useModuleState student_tracking ×3",
      // the pronunciation guide of a Speaking question (off by default)
      // device_limit (off by default): the settings tab and the devices card on the student's page
      "pages/settings/v2/SettingsV2.tsx useFeature device_limit",
      "pages/speaking/usePronunciationGuide.ts useFlag pronunciation_reference",
      "pages/speaking/useSpeakingEnabled.ts useFeature ai_speaking",
      "pages/students/StudentProfilePage.tsx useFeature interactive_questions",
      "pages/students/StudentProfilePage.tsx useFeatureState exams",
      "pages/students/StudentProfilePage.tsx useModuleState student_tracking",
      "pages/students/v2/StudentDevices.tsx useFeature device_limit",
      "pages/students/v2/StudentProfileV2.tsx useFeature interactive_questions",
      "pages/students/v2/StudentProfileV2.tsx useFeatureState exams",
      "pages/students/v2/StudentProfileV2.tsx useModuleState student_tracking",
      "pages/studio/LazyLectureStudio.tsx FeatureRoute lecture_studio",
      "pages/studio/LazyLectureStudio.tsx RequireArea library",
      "pages/studio/LectureStudioPage.tsx useFeature interactive_questions",
      "pages/studio/LectureStudioPage.tsx useFeature lecture_chapters",
      "pages/studio/LectureStudioPage.tsx useFeature vstream_video",
      "pages/studio/access.ts useCanOpenStudio -",
      "pages/studio/access.ts useFeature lecture_studio ×2",
      "pages/studio/v2/LectureStudioV2.tsx useFeature interactive_questions",
      "pages/studio/v2/LectureStudioV2.tsx useFeature lecture_chapters",
      "pages/studio/v2/LectureStudioV2.tsx useFeature vstream_video",
      // flags PR 5: question bank, assessment editor and the four exams pages
      "router/index.tsx FeatureRoute ai_speaking ×3",
      "router/index.tsx FeatureRoute exams ×5",
      // flags PR 6: the Orders page
      "router/index.tsx FeatureRoute online_sales",
      // flags PR 7: the Behaviour page
      "router/index.tsx FeatureRoute student_tracking",
      "router/index.tsx FlagRoute behavior_tracking",
      "router/index.tsx RequireArea behavior",
      "router/index.tsx RequireArea courses ×3",
      "router/index.tsx RequireArea examManage",
      "router/index.tsx RequireArea examReview ×3",
      "router/index.tsx RequireArea exams",
      "router/index.tsx RequireArea library ×2",
      "router/index.tsx RequireArea orders",
      "router/index.tsx RequireArea questionBank ×2",
      "router/index.tsx RequireArea reports",
      "router/index.tsx RequireArea settings",
      "router/index.tsx RequireArea speaking",
      "router/index.tsx RequireArea staff",
      "router/index.tsx RequireArea studentProfile",
      "router/index.tsx RequireArea students",
    ]);
  });

  it("the redesigned course builder reads the same checks as the current one (CourseBuilderPage.tsx)", () => {
    const keys = (files: string[]) => new Set(files.flatMap((f) =>
      [...stripComments(f).matchAll(CHECK)].map((m) => (m[1] ? `${m[1]} ${m[2] ?? "-"}` : `${m[3]} ${m[4]}`))));
    const v1 = keys([read("pages/courses/CourseBuilderPage.tsx")]);
    const v2 = keys(Object.entries(SOURCES).filter(([f]) => f.startsWith("pages/courses/v2/")).map(([, code]) => code));
    expect([...v2].sort()).toEqual([...v1].sort());
  });

  it("the redesigned staff home reads the same checks, areas and API hooks as the current one (OverviewPage.tsx)", () => {
    const keys = (code: string) => new Set([...stripComments(code).matchAll(CHECK)].map((m) => (m[1] ? `${m[1]} ${m[2] ?? "-"}` : `${m[3]} ${m[4]}`)));
    const areas = (code: string) => new Set([...stripComments(code).matchAll(/\bcanArea\(\s*["']([A-Za-z]+)["']\s*\)/g)].map((m) => m[1]));
    const hooks = (code: string) => new Set([...stripComments(code).matchAll(/\buse[A-Z]\w*(?:Query|Mutation)\b/g)].map((m) => m[0]));
    const v1 = read("pages/overview/OverviewPage.tsx");
    const v2 = read("pages/overview/v2/StaffHomeV2.tsx");
    expect([...keys(v2)].sort()).toEqual([...keys(v1)].sort());
    expect([...areas(v2)].sort()).toEqual([...areas(v1)].sort());
    expect([...hooks(v2)].sort()).toEqual(["useGetOverviewQuery"]);
    expect([...hooks(v1)].sort()).toEqual(["useGetOverviewQuery"]);
  });

  it("the v2 staff home header search (§23a) adds one call and no check of its own, and only the v2 home draws it", () => {
    const code = stripComments(read("pages/overview/v2/HeaderSearch.tsx"));
    expect([...new Set([...code.matchAll(/\buse[A-Z]\w*(?:Query|Mutation)\b/g)].map((m) => m[0]))]).toEqual(["useDashboardSearchQuery"]);
    expect([...code.matchAll(CHECK)]).toEqual([]);
    expect(code).not.toMatch(/\bcanArea\(|\bcan\(/); // the server decides the sections (absent key = no access)
    const users = Object.entries(SOURCES).filter(([f, c]) => f !== "pages/overview/v2/HeaderSearch.tsx" && /\bHeaderSearch\b/.test(stripComments(c))).map(([f]) => f);
    expect(users).toEqual(["pages/overview/v2/StaffHomeV2.tsx"]);
    expect(stripComments(read("pages/overview/OverviewPage.tsx"))).not.toMatch(/HeaderSearch|useDashboardSearchQuery/);
  });

  // device_limit (docs/DEVICE_LIMIT.md) exists in the redesigned staff app only: its card is left out of the comparison
  // below and held to its own list here.
  const DEVICES_CARD = "pages/students/v2/StudentDevices.tsx";
  it("the devices card of the v2 profile: its one feature check and three calls; the server decides who sees and changes", () => {
    const code = stripComments(read(DEVICES_CARD));
    expect([...code.matchAll(CHECK)].map((m) => `${m[1]} ${m[2]}`)).toEqual(["useFeature device_limit"]);
    expect([...new Set([...code.matchAll(/\buse[A-Z]\w*(?:Query|Mutation)\b/g)].map((m) => m[0]))].sort()).toEqual([
      "useGetStudentDevicesQuery", "useRemoveStudentDeviceMutation", "useSetStudentDeviceLimitMutation"]);
    expect(code).not.toMatch(/\bcanArea\(|\bcan\(/);
    const users = Object.entries(SOURCES).filter(([f, c]) => f !== DEVICES_CARD && /\bStudentDevices\b.*from "\.\/StudentDevices"/.test(stripComments(c))).map(([f]) => f);
    expect(users).toEqual(["pages/students/v2/StudentProfileV2.tsx"]);
  });

  it("the redesigned Students screens read the same checks, areas, permissions and API hooks as the current ones", () => {
    const code = (files: string[]) => files.map((f) => stripComments(read(f))).join("\n");
    const v1 = code(["pages/students/StudentsPage.tsx", "pages/students/StudentProfilePage.tsx", "pages/students/StudentActions.tsx", "pages/students/InteractiveResultsTab.tsx"]);
    const v2 = Object.entries(SOURCES).filter(([f]) => f.startsWith("pages/students/v2/") && f !== DEVICES_CARD).map(([, c]) => stripComments(c)).join("\n");
    const sets = {
      checks: (c: string) => [...c.matchAll(CHECK)].map((m) => (m[1] ? `${m[1]} ${m[2] ?? "-"}` : `${m[3]} ${m[4]}`)),
      areas: (c: string) => [...c.matchAll(/\bcanArea\(\s*["']([A-Za-z]+)["']\s*\)/g)].map((m) => m[1]),
      perms: (c: string) => [...c.matchAll(/["']((?:students|courses|payments)\.(?:view|change|add|delete)_[a-z_]+)["']/g)].map((m) => m[1]),
      // the profile's server-sent switches (actions.*, permissions.*) as well
      profile: (c: string) => [...c.matchAll(/\b(?:a|p\.actions|p\.permissions)\.([a-z_]+)\b/g)].map((m) => m[1]),
      hooks: (c: string) => [...c.matchAll(/\buse[A-Z]\w*(?:Query|Mutation)\b/g)].map((m) => m[0]),
    };
    for (const [name, get] of Object.entries(sets)) {
      const uniq = (c: string) => [...new Set(get(c))].sort();
      expect([name, uniq(v2)]).toEqual([name, uniq(v1)]);
      expect([name, uniq(v1).length > 0]).toEqual([name, true]);
    }
    expect([...new Set(sets.hooks(v1))].length).toBeGreaterThanOrEqual(15);
    expect(new Set(sets.perms(v1))).toEqual(new Set(["students.change_generalsecondarystudent", "students.change_igstudent",
      "students.change_adultlearner", "courses.view_assessmentattempt"]));
  });

  it("the redesigned orders screen reads the same checks, permission and calls as the current one (OrdersPage.tsx, ProofPanel.tsx)", () => {
    const keys = (code: string) => [...stripComments(code).matchAll(CHECK)].map((m) => (m[1] ? `${m[1]} ${m[2] ?? "-"}` : `${m[3]} ${m[4]}`)).sort();
    const perms = (code: string) => new Set([...stripComments(code).matchAll(/\bcan\("([^"]+)"\)/g)].map((m) => m[1]));
    const hooks = (code: string) => new Set([...stripComments(code).matchAll(/\buse[A-Z]\w*(?:Query|Mutation)\b|\buseOrdersList\b/g)].map((m) => m[0]));
    const page = read("pages/orders/OrdersPage.tsx"); // the switch reads no check of its own
    const v1 = page + read("pages/orders/ProofPanel.tsx");
    const v2 = read("pages/orders/v2/OrdersV2.tsx");
    expect(keys(v2)).toEqual(keys(v1));
    expect(keys(v2)).toEqual([]);
    expect([...perms(v2)]).toEqual(["payments.change_order"]);
    expect([...perms(v2)].sort()).toEqual([...perms(v1)].sort());
    expect([...hooks(v2)].sort()).toEqual([...hooks(v1)].sort());
    // the same decision guards as the current row and ProofPanel
    for (const guard of [
      'order.status === "PENDING" && canDecide',
      'canDecide && order.status === "PENDING" && order.proof_status === "SUBMITTED"',
      'order.status === "CANCELLED" && order.proof_status === "NONE"',
    ]) {
      expect(v1).toContain(guard);
      expect(v2).toContain(guard);
    }
  });

  it("the redesigned library reads the same checks, permissions and list call as the current one (LibraryPage.tsx)", () => {
    const keys = (code: string) => [...stripComments(code).matchAll(CHECK)].map((m) => (m[1] ? `${m[1]} ${m[2] ?? "-"}` : `${m[3]} ${m[4]}`)).sort();
    const perms = (code: string) => new Set([...stripComments(code).matchAll(/\bcan\(`([^`]+)`\)/g)].map((m) => m[1]));
    const hooks = (code: string) => new Set([...stripComments(code).matchAll(/\buse[A-Z]\w*(?:Query|Mutation)\b|\buseLibraryActions\b/g)].map((m) => m[0]));
    const page = read("pages/library/LibraryPage.tsx");
    const v1 = page.slice(page.indexOf("function LibraryV1()"), page.indexOf("export function EditDialog"));
    const v2 = read("pages/library/v2/LibraryV2.tsx");
    expect(keys(v2)).toEqual(keys(v1));
    expect(keys(v2)).toEqual(["FeatureGate lecture_studio", "FeatureGate lecture_studio"]);
    expect([...perms(v2)].sort()).toEqual([...perms(v1)].sort());
    expect([...hooks(v2)].sort()).toEqual([...hooks(v1)].sort());
    // the create / edit dialog (uploads, studio link under useCanOpenStudio) is the current one, reused
    expect(v2).toMatch(/import \{ EditDialog \} from "\.\.\/LibraryPage"/);
  });

  it("the redesigned staff & permissions screen keeps the same guards, bodies and calls as the current one (StaffPage.tsx)", () => {
    const hooks = (code: string) => [...new Set([...code.matchAll(/\buse[A-Z]\w*(?:Query|Mutation)\b/g)].map((m) => m[0]))].sort();
    const shared = stripComments(read("pages/staff/useStaffPage.tsx"));
    const v1 = stripComments(read("pages/staff/StaffPage.tsx"));
    const v2 = Object.entries(SOURCES).filter(([f]) => f.startsWith("pages/staff/v2/") && !f.endsWith(".test.tsx"))
      .map(([, c]) => stripComments(c)).join("\n");
    // every call lives in the shared hooks; both screens read only "me" themselves
    expect(hooks(shared)).toEqual(["useCreateRoleMutation", "useCreateStaffMutation", "useDeleteRoleMutation", "useDeleteStaffMutation",
      "useDuplicateRoleMutation", "useListRolesPageQuery", "useListRolesQuery", "useListStaffQuery", "useLogoutStaffMutation",
      "usePermissionCatalogQuery", "useStaffMeQuery", "useUpdateRoleMutation", "useUpdateStaffMutation"]);
    expect(hooks(v1)).toEqual(["useStaffMeQuery"]);
    expect(hooks(v2)).toEqual(["useStaffMeQuery"]);
    for (const hook of ["useStaffUsers()", "useStaffEditor({ member, isSelf, onSaved })", "useResetPassword({ member, onDone })", "useRolesList()", "useRoleEditor({"]) {
      expect(v1).toContain(hook);
      expect(v2).toContain(hook);
    }
    // who may edit whom, superuser-only parts, what a save sends, what may be granted (moved unchanged from StaffPage.tsx)
    for (const rule of [
      "const canManage = !!me?.can_manage_staff;",
      "const manageable = (s: StaffMember) => canManage && s.id !== me?.id && (me?.is_superuser || !s.is_superuser);",
      "const grantable = (codes: string[]) => me?.is_superuser || codes.every((c) => me?.permissions.includes(c));",
      "if (!isSelf) {",
      "body.roles = superuser ? [] : [...selectedRoles];",
      "body.permissions = superuser ? [] : [...extra].filter((p) => !viaRoles.has(p));",
      "if (me?.is_superuser) body.is_superuser = superuser;",
      "if (!member) body.password = password;",
      "if (!grantable(added)) { setMessage(t(\"staff.youCanTGrantPermissions\")); return; }",
      "await update({ id: member.id, password: pw }).unwrap();",
      "run(update({ id: s.id, is_active: !s.is_active }).unwrap());",
      "const readOnly = !canEdit || !!role?.is_builtin;",
      "const isSuper = !!me?.is_superuser;",
    ]) expect(shared).toContain(rule);
    // the same guards in both screens
    for (const guard of [
      "me && !me.can_manage_staff",
      "manageable(s) && (",
      "s.id === me?.id && me?.is_superuser && (",
      "canManage && ",
      "me?.is_superuser && (",
      "const allowed = on || grantable(r.permissions);",
      "disabled={!allowed}",
      "isSelf ? (",
      "!superuser && (",
      "!member && (",
      "isSuper ? ",
      "canEdit={isSuper}",
      "role && canEdit && ",
      "role && canEdit && !role.is_builtin && ",
      "!readOnly && ",
      "onChange={readOnly ? undefined : setPerms} readOnly={readOnly}",
      "onChange={changeExtra} inherited={viaRoles}",
      'isSelf={editing !== "new" && editing.id === me?.id}',
    ]) {
      expect([guard, v1.includes(guard)]).toEqual([guard, true]);
      expect([guard, v2.includes(guard)]).toEqual([guard, true]);
    }
    // the password: the one field when creating and the new-password dialog, as now; never stored or logged
    expect(v2.match(/type=\{show(?:Pw)? \? "text" : "password"\}/g)).toHaveLength(2);
    expect(v1.match(/type=\{show(?:Pw)? \? "text" : "password"\}/g)).toHaveLength(2);
    for (const code of [v2, shared]) expect(code).not.toMatch(/console\.|localStorage|sessionStorage/);
    // the permission grid: one rule set for both grids
    expect(stripComments(read("components/staff/PermissionMatrix.tsx"))).toContain("usePermissionMatrix(props)");
    expect(stripComments(read("pages/staff/v2/PermissionGrid.tsx"))).toContain("usePermissionMatrix(props)");
  });

  it("the redesigned settings screen shows the same tables under the same permissions as the current one (SettingsPage.tsx)", () => {
    const v1 = stripComments(read("pages/settings/SettingsPage.tsx"));
    const v2 = stripComments(read("pages/settings/v2/SettingsV2.tsx"));
    const shared = stripComments(read("pages/settings/useLookupTable.ts"));
    // the tables and the Django model behind each (its view / add / change / delete permissions)
    expect([...v1.matchAll(/perm: "([a-z_]+\.[a-z]+)"/g)].map((m) => m[1])).toEqual([
      "courses.questiontopic", "settings_app.notecategory", "settings_app.nationality", "settings_app.governorate",
      "settings_app.educationsystem", "settings_app.contacttimeslot", "settings_app.englishlevel"]);
    expect(v1).toContain("<SettingsV2 tabs={TABS} />");
    expect(v2).not.toMatch(/perm:/);
    // the one check of its own: the Student devices tab (device_limit, redesigned app only), on the settings tables' permissions
    expect(v2.match(/\bcan\(\s*["'`][^)]*\)/g)).toEqual(["can(`settings_app.${verb}_${table}`)"]);
    expect(shared).toContain("return `${app}.${action}_${model}`;");
    for (const check of [
      'filter((tab) => can(permOf(tab, "view")))',
      'allowed={{ add: can(permOf(tab, "add")), change: can(permOf(tab, "change")), delete: can(permOf(tab, "delete")) }}',
      "allowed.add && !adding && (",
      "allowed.change && ",
      "allowed.delete && ",
      "disabled={!allowed.change}",
      "useLookupTable(tab)",
    ]) {
      expect([check, v1.includes(check)]).toEqual([check, true]);
      expect([check, v2.includes(check)]).toEqual([check, true]);
    }
    const hooks = (code: string) => [...new Set([...code.matchAll(/\buse[A-Z]\w*(?:Query|Mutation)\b/g)].map((m) => m[0]))].sort();
    expect(hooks(shared)).toEqual(["useCreateLookupMutation", "useDeleteLookupMutation", "useGetLookupPageQuery", "useUpdateLookupMutation"]);
    expect(hooks(v1)).toEqual([]);
    expect(hooks(v2)).toEqual([]);
  });

  // Wave 4: each redesigned exams / question-bank screen against the screen it replaces. `v1` is the current
  // screen's file; `v2` the redesigned screen's own files (shared pieces it reuses are listed in both).
  const SAME_AS: { name: string; v1: string[]; v2: string[] }[] = [
    { name: "question bank", v1: ["pages/questions/QuestionBankPage.tsx"],
      v2: ["pages/questions/v2/QuestionBankV2.tsx", "pages/questions/v2/QuestionForm.tsx"] },
    { name: "assessment editor", v1: ["pages/assessments/AssessmentEditorPage.tsx"], v2: ["pages/assessments/v2/AssessmentEditorV2.tsx"] },
    { name: "grading list", v1: ["pages/exams/ExamReviewStudentsPage.tsx"],
      v2: ["pages/exams/v2/ExamReviewStudentsV2.tsx", "pages/exams/v2/ExamsTabsV2.tsx"] },
    { name: "grading screen", v1: ["pages/exams/StudentExamReviewPage.tsx"], v2: ["pages/exams/v2/StudentExamReviewV2.tsx"] },
    { name: "exam management", v1: ["pages/exams/ExamsPage.tsx"], v2: ["pages/exams/v2/ExamsManageV2.tsx"] },
  ];
  it.each(SAME_AS)("the redesigned $name reads the same checks, permissions, areas and API hooks as the current one", ({ v1, v2 }) => {
    const sets = (files: string[]) => {
      const code = files.map((f) => stripComments(read(f))).join("\n");
      const all = (re: RegExp) => [...new Set([...code.matchAll(re)].map((m) => m[1] ?? m[0]))].sort();
      return {
        checks: [...new Set([...code.matchAll(CHECK)].map((m) => (m[1] ? `${m[1]} ${m[2] ?? "-"}` : `${m[3]} ${m[4]}`)))].sort(),
        perms: all(/\bcan(?:Any)?\(\s*["']([a-z_]+\.[a-z_]+)["']/g),
        areas: all(/\bcanArea\(\s*["']([A-Za-z]+)["']\s*\)/g),
        hooks: all(/\buse[A-Z]\w*(?:Query|Mutation)\b/g),
      };
    };
    const old = sets(v1);
    expect(sets(v2)).toEqual(old);
    expect(old.hooks.length).toBeGreaterThan(0);
  });

  it("the redesigned question bank does not depend on the exam screens (shared core, all-modules-behind-flags §8.1)", () => {
    const files = Object.keys(SOURCES).filter((f) => f.startsWith("pages/questions/"));
    expect(files.length).toBeGreaterThan(2);
    for (const f of files) expect(stripComments(read(f))).not.toMatch(/from ["'](?:@\/pages\/(?:exams|assessments)|\.\.\/(?:\.\.\/)?(?:exams|assessments))/);
  });

  it("the redesigned reports read the same checks, areas and report calls as the current ones (ReportsPage.tsx and its tabs)", () => {
    const sets = (files: string[]) => {
      const code = files.map((f) => stripComments(read(f))).join("\n");
      const all = (re: RegExp) => [...new Set([...code.matchAll(re)].map((m) => m[1] ?? m[0]))].sort();
      return {
        checks: [...code.matchAll(CHECK)].map((m) => (m[1] ? `${m[1]} ${m[2] ?? "-"}` : `${m[3]} ${m[4]}`)).sort(),
        perms: all(/\bcan(?:Any)?\(\s*["'`]([a-z_]+\.[a-z_]+)["'`]/g),
        areas: all(/\bcanArea\(\s*["']([A-Za-z]+)["']\s*\)/g),
        hooks: all(/\buse[A-Z]\w*(?:Query|Mutation)\b|\buse(?:ReportsFilters|AtRiskReport|CoursesReport|LectureFunnel|ExamsReport|IntegrityReport)\b/g),
      };
    };
    const v1 = sets(["pages/reports/ReportsPage.tsx", "pages/reports/OverviewTab.tsx", "pages/reports/AtRiskTab.tsx",
      "pages/reports/CoursesTab.tsx", "pages/reports/ExamsTab.tsx", "pages/reports/IntegrityTab.tsx"]);
    const v2 = sets(["pages/reports/v2/ReportsV2.tsx", "pages/reports/v2/ReportTabsV2.tsx"]);
    expect(v2).toEqual(v1);
    expect(v1.areas).toEqual(["examReview", "studentProfile"]);
    expect(v1.hooks).toEqual(["useAtRiskReport", "useCoursesReport", "useExamsReport", "useGetOverviewReportQuery",
      "useIntegrityReport", "useLectureFunnel", "useReportsFilters"]);
    // the tab rules both screens share (moved unchanged from ReportsPage.tsx)
    const shared = stripComments(read("pages/reports/useReports.ts"));
    for (const rule of [
      '{ key: "overview", icon: BarChart3, show: true }',
      '{ key: "atRisk", icon: AlertTriangle, show: canAny(...STUDENT_VIEW, "courses.view_assessmentattempt") }',
      '{ key: "courses", icon: BookOpen, show: canAny("courses.view_course") }',
      '{ key: "exams", icon: ClipboardCheck, show: exams && canAny("courses.view_assessmentattempt") }',
      // flags PR 7: the integrity tab also needs the student_tracking key
      '{ key: "integrity", icon: ShieldAlert, show: tracking && canAny("tracking.view_behaviorevent") }',
      'useGetCoursesQuery(undefined, { skip: !canAny("courses.view_course") })',
    ]) expect(shared).toContain(rule);
    // the redesigned charts read the scoped redesign variables: the --color-ui-* aliases are empty inside .staff-v2
    expect(stripComments(read("components/charts/ChartsV2.tsx"))).not.toMatch(/--color-ui-/);
    // the report links keep their area checks
    for (const [file, n] of [["pages/reports/v2/ReportTabsV2.tsx", 3]] as const) {
      expect(stripComments(read(file)).match(/canArea\(/g)).toHaveLength(n);
    }
  });

  it("the redesigned behaviour screen reads the same checks, area and calls, and shows the same fields (BehaviorPage.tsx)", () => {
    const sets = (files: string[]) => {
      const code = files.map((f) => stripComments(read(f))).join("\n");
      const all = (re: RegExp) => [...new Set([...code.matchAll(re)].map((m) => m[1] ?? m[0]))].sort();
      return {
        checks: [...code.matchAll(CHECK)].map((m) => (m[1] ? `${m[1]} ${m[2] ?? "-"}` : `${m[3]} ${m[4]}`)).sort(),
        perms: all(/\bcan(?:Any)?\(\s*["'`]([a-z_]+\.[a-z_]+)["'`]/g),
        areas: all(/\bcanArea\(\s*["']([A-Za-z]+)["']\s*\)/g),
        hooks: all(/\buse[A-Z]\w*(?:Query|Mutation)\b|\buseBehavior\b/g),
        // behaviour data concerns minors: the session / event fields each screen reads
        fields: all(/\b(?:s|ev)\.([a-z_]+)\b/g),
      };
    };
    const v1 = sets(["pages/behavior/BehaviorPage.tsx"]);
    const v2 = sets(["pages/behavior/v2/BehaviorV2.tsx"]);
    expect(v2).toEqual(v1);
    expect(v1.areas).toEqual(["studentProfile"]);
    expect(v1.hooks).toEqual(["useBehavior"]);
    expect(v1.fields).toEqual(["ended_at", "event_type", "id", "page", "page_views", "started_at", "timestamp", "total_idle_seconds",
      "user", "user_name", "user_phone"]);
    // the route keeps its flag and area (snapshot above); the event summary is the shared one, with its time units in the page's language
    expect(stripComments(read("pages/behavior/v2/BehaviorV2.tsx"))).toMatch(/describe\(ev, formatDurationV2\)/);
  });

  it("staff_ui_v2 is read in exactly one place (the switch above the shell)", () => {
    const readers = Object.entries(SOURCES)
      .filter(([, code]) => /['"]staff_ui_v2['"]/.test(stripComments(code)))
      .map(([file]) => file);
    expect(readers).toEqual(["lib/uiVersion.ts"]);
  });
});

describe("staff tokens stay in step with the student tokens", () => {
  it("same declarations, only the selectors scoped to .staff-v2", () => {
    const body = (css: string) => css.split("*/\n").slice(1).join("*/\n");
    expect(body(STAFF_TOKENS)).toBe(
      body(studentTokens).replace(":root {", ".staff-v2 {").replace(".dark {", '.staff-v2[data-staff-theme="dark"] {'),
    );
  });

  // Vitest serves every .css import (?raw included) as an empty module, so the comparison above compares two empty
  // strings. The same check on the files as they are on disk:
  it("the same, read from disk (the stylesheets are not empty)", async () => {
    const fs = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as { readFileSync: (p: string, enc: string) => string };
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd(); // the dashboard app (npm test)
    const staff = fs.readFileSync(`${cwd}/src/styles/tokens.css`, "utf8");
    const student = fs.readFileSync(`${cwd}/../frontend/src/styles/tokens.css`, "utf8");
    const body = (css: string) => css.split("*/\n").slice(1).join("*/\n");
    expect(body(staff)).toMatch(/\.staff-v2 \{[\s\S]*--ui-brand-primary/);
    expect(body(student)).toMatch(/:root \{/);
    expect(body(staff)).toBe(
      body(student).replace(":root {", ".staff-v2 {").replace(".dark {", '.staff-v2[data-staff-theme="dark"] {'),
    );
  });
});
