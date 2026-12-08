import { createBrowserRouter, Navigate } from "react-router-dom";
import { AppLayout } from "@/components/layout/AppLayout";
import { StaffUiVersionProvider } from "@/components/StaffUiVersionProvider";
import { LoginPage } from "@/pages/auth/LoginPage";
import { OverviewPage } from "@/pages/overview/OverviewPage";
import { CoursesPage } from "@/pages/courses/CoursesPage";
import { CourseEditorPage } from "@/pages/courses/CourseEditorPage";
import { StudentsPage } from "@/pages/students/StudentsPage";
import { OrdersPage } from "@/pages/orders/OrdersPage";
import { StaffPage } from "@/pages/staff/StaffPage";
import { ReportsPage } from "@/pages/reports/ReportsPage";
import { BehaviorPage } from "@/pages/behavior/BehaviorPage";
import { SettingsPage } from "@/pages/settings/SettingsPage";
import { FeatureRoute } from "@/components/FeatureRoute";
import { ExamsPage } from "@/pages/exams/ExamsPage";
import { ExamsHome, ExamReviewStudentsPage } from "@/pages/exams/ExamReviewStudentsPage";
import { StudentExamReviewPage } from "@/pages/exams/StudentExamReviewPage";
import { StudentProfilePage } from "@/pages/students/StudentProfilePage";
import { CourseBuilderPage } from "@/pages/courses/CourseBuilderPage";
import { LibraryPage } from "@/pages/library/LibraryPage";
import { QuestionBankPage } from "@/pages/questions/QuestionBankPage";
import { AssessmentEditorPage } from "@/pages/assessments/AssessmentEditorPage";
import { AuthGuard } from "@/components/AuthGuard";
import { RequireArea } from "@/components/RequireArea";
import { FlagRoute } from "@/components/FlagRoute";
import { StudioRoute } from "@/pages/studio/LazyLectureStudio";

export const router = createBrowserRouter([
  {
    path: "/login",
    element: <LoginPage />,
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
      { path: "assessments/:assessmentId", element: <FeatureRoute feature="exams"><RequireArea area="library"><AssessmentEditorPage /></RequireArea></FeatureRoute> },
      { path: "exams", element: <FeatureRoute feature="exams"><RequireArea area="exams"><ExamsHome /></RequireArea></FeatureRoute> },
      { path: "exams/review", element: <FeatureRoute feature="exams"><RequireArea area="examReview"><ExamReviewStudentsPage /></RequireArea></FeatureRoute> },
      { path: "exams/review/:userId", element: <FeatureRoute feature="exams"><RequireArea area="examReview"><StudentExamReviewPage /></RequireArea></FeatureRoute> },
      { path: "exams/manage", element: <FeatureRoute feature="exams"><RequireArea area="examManage"><ExamsPage /></RequireArea></FeatureRoute> },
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
