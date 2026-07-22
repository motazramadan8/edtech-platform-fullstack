import { createBrowserRouter, Navigate } from "react-router-dom";
import { AppLayout } from "@/components/layout/AppLayout";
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
import { ExamsPage } from "@/pages/exams/ExamsPage";
import { AuthGuard } from "@/components/AuthGuard";

export const router = createBrowserRouter([
  {
    path: "/login",
    element: <LoginPage />,
  },
  {
    path: "/",
    element: (
      <AuthGuard>
        <AppLayout />
      </AuthGuard>
    ),
    children: [
      { index: true, element: <OverviewPage /> },
      { path: "courses", element: <CoursesPage /> },
      { path: "courses/:courseId", element: <CourseEditorPage /> },
      { path: "exams", element: <ExamsPage /> },
      { path: "students", element: <StudentsPage /> },
      { path: "orders", element: <OrdersPage /> },
      { path: "staff", element: <StaffPage /> },
      { path: "reports", element: <ReportsPage /> },
      { path: "behavior", element: <BehaviorPage /> },
      { path: "settings", element: <SettingsPage /> },
    ],
  },
  {
    path: "*",
    element: <Navigate to="/" replace />,
  },
]);
