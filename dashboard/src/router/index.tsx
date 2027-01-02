import { lazy, type ComponentType } from "react";
import { createBrowserRouter, Navigate } from "react-router-dom";
import { AppLayout } from "@/components/layout/AppLayout";
import { StaffUiVersionProvider } from "@/components/StaffUiVersionProvider";
import { LoginPage } from "@/pages/auth/LoginPage";
import { FeatureRoute } from "@/components/FeatureRoute";
import { AuthGuard } from "@/components/AuthGuard";
import { RequireArea } from "@/components/RequireArea";
import { FlagRoute } from "@/components/FlagRoute";
import { StudioRoute } from "@/pages/studio/LazyLectureStudio";

// Every page is its own chunk, loaded on its first visit (PageOutlet shows the loading line and catches a chunk that
// fails). The login page and the guards stay in the first bundle.
function page<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  return lazy(() => load().then((m) => ({ default: m[name] })));
}
const OverviewPage = page(() => import("@/pages/overview/OverviewPage"), "OverviewPage");
const CoursesPage = page(() => import("@/pages/courses/CoursesPage"), "CoursesPage");
const CourseEditorPage = page(() => import("@/pages/courses/CourseEditorPage"), "CourseEditorPage");
const StudentsPage = page(() => import("@/pages/students/StudentsPage"), "StudentsPage");
const OrdersPage = page(() => import("@/pages/orders/OrdersPage"), "OrdersPage");
const StaffPage = page(() => import("@/pages/staff/StaffPage"), "StaffPage");
const ReportsPage = page(() => import("@/pages/reports/ReportsPage"), "ReportsPage");
const BehaviorPage = page(() => import("@/pages/behavior/BehaviorPage"), "BehaviorPage");
const SettingsPage = page(() => import("@/pages/settings/SettingsPage"), "SettingsPage");
const ExamsPage = page(() => import("@/pages/exams/ExamsPage"), "ExamsPage");
const ExamsHome = page(() => import("@/pages/exams/ExamReviewStudentsPage"), "ExamsHome");
const ExamReviewStudentsPage = page(() => import("@/pages/exams/ExamReviewStudentsPage"), "ExamReviewStudentsPage");
const StudentExamReviewPage = page(() => import("@/pages/exams/StudentExamReviewPage"), "StudentExamReviewPage");
const StudentProfilePage = page(() => import("@/pages/students/StudentProfilePage"), "StudentProfilePage");
const CourseBuilderPage = page(() => import("@/pages/courses/CourseBuilderPage"), "CourseBuilderPage");
const LibraryPage = page(() => import("@/pages/library/LibraryPage"), "LibraryPage");
const SpeakingQuestionPage = page(() => import("@/pages/speaking/SpeakingQuestionPage"), "SpeakingQuestionPage");
const QuestionBankPage = page(() => import("@/pages/questions/QuestionBankPage"), "QuestionBankPage");
const AiMinutesPage = page(() => import("@/pages/speaking/AiMinutesPage"), "AiMinutesPage");
const SpeakingReviewPage = page(() => import("@/pages/speaking/SpeakingReviewPage"), "SpeakingReviewPage");
const AssessmentEditorPage = page(() => import("@/pages/assessments/AssessmentEditorPage"), "AssessmentEditorPage");

export const router = createBrowserRouter([
  {
    path: "/login",
    element: <StaffUiVersionProvider><LoginPage /></StaffUiVersionProvider>,
  },
  {
    path: "/",
    element: (
      <AuthGuard>
        <StaffUiVersionProvider>
          <AppLayout />
        </StaffUiVersionProvider>
      </AuthGuard>
    ),
    children: [
      { index: true, element: <OverviewPage /> },
      { path: "courses", element: <RequireArea area="courses"><CoursesPage /></RequireArea> },
      { path: "courses/:courseId", element: <RequireArea area="courses"><CourseBuilderPage /></RequireArea> },
      // Pre-library editor kept temporarily for staff familiarity (writes are synced server-side).
      { path: "courses/:courseId/legacy", element: <RequireArea area="courses"><CourseEditorPage /></RequireArea> },
      { path: "library", element: <RequireArea area="library"><LibraryPage /></RequireArea> },
      { path: "studio/lectures/:lectureId", element: <StudioRoute /> },
      { path: "question-bank", element: <RequireArea area="questionBank"><QuestionBankPage /></RequireArea> },
      { path: "question-bank/speaking/:questionId", element: <FeatureRoute feature="ai_speaking"><RequireArea area="questionBank"><SpeakingQuestionPage /></RequireArea></FeatureRoute> },
      { path: "assessments/:assessmentId", element: <FeatureRoute feature="exams"><RequireArea area="library"><AssessmentEditorPage /></RequireArea></FeatureRoute> },
      { path: "exams", element: <FeatureRoute feature="exams"><RequireArea area="exams"><ExamsHome /></RequireArea></FeatureRoute> },
      { path: "exams/review", element: <FeatureRoute feature="exams"><RequireArea area="examReview"><ExamReviewStudentsPage /></RequireArea></FeatureRoute> },
      { path: "exams/review/:userId", element: <FeatureRoute feature="exams"><RequireArea area="examReview"><StudentExamReviewPage /></RequireArea></FeatureRoute> },
      { path: "exams/review/:userId/speaking/:recordId", element: <FeatureRoute feature="ai_speaking"><RequireArea area="examReview"><SpeakingReviewPage /></RequireArea></FeatureRoute> },
      { path: "exams/manage", element: <FeatureRoute feature="exams"><RequireArea area="examManage"><ExamsPage /></RequireArea></FeatureRoute> },
      { path: "speaking", element: <FeatureRoute feature="ai_speaking"><RequireArea area="speaking"><AiMinutesPage /></RequireArea></FeatureRoute> },
      { path: "students", element: <RequireArea area="students"><StudentsPage /></RequireArea> },
      { path: "students/:userId/profile", element: <RequireArea area="studentProfile"><StudentProfilePage /></RequireArea> },
      { path: "orders", element: <FeatureRoute feature="online_sales"><RequireArea area="orders"><OrdersPage /></RequireArea></FeatureRoute> },
      { path: "staff", element: <RequireArea area="staff"><StaffPage /></RequireArea> },
      { path: "reports", element: <RequireArea area="reports"><ReportsPage /></RequireArea> },
      { path: "behavior", element: <FeatureRoute feature="student_tracking"><FlagRoute flag="behavior_tracking"><RequireArea area="behavior"><BehaviorPage /></RequireArea></FlagRoute></FeatureRoute> },
      { path: "settings", element: <RequireArea area="settings"><SettingsPage /></RequireArea> },
    ],
  },
  {
    path: "*",
    element: <Navigate to="/" replace />,
  },
]);
