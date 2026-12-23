import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { FeatureRoute } from "@/components/FeatureRoute";
import LandingPage from "@client/Landing"; // client-specific marketing page (white-label)
import { PendingGuard } from "@/components/auth/PendingGuard";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { ParentGuard } from "@/components/auth/ParentGuard";
import { DevtoolsGuard } from "@/components/DevtoolsGuard";
import { ContentProtectionGuard } from "@/components/ContentProtectionGuard";
import { TrackerBridge } from "@/components/TrackerBridge";
import { FlagRoute } from "@/components/FlagRoute";
import { UiVersionProvider } from "@/components/UiVersionProvider";
import { SuspensionGate } from "@/components/SuspensionGate";
import { LazyPages, PageLoading } from "@/components/PageLoading";

const Login = lazy(() => import("@/pages/auth/Login"));
const Register = lazy(() => import("@/pages/auth/Register"));
const PendingApproval = lazy(() => import("@/pages/auth/PendingApproval"));
const Dashboard = lazy(() => import("@/pages/dashboard/Dashboard"));
const CoursesPage = lazy(() => import("@/pages/dashboard/CoursesPage"));
const CourseDetail = lazy(() => import("@/pages/dashboard/CourseDetail"));
const ModuleDetail = lazy(() => import("@/pages/dashboard/ModuleDetail"));
const LecturePage = lazy(() => import("@/pages/dashboard/LecturePage"));
const DocumentPage = lazy(() => import("@/pages/dashboard/DocumentPage"));
const AssessmentPage = lazy(() => import("@/pages/dashboard/AssessmentPage"));
const CartPage = lazy(() => import("@/pages/dashboard/CartPage"));
const CheckoutPage = lazy(() => import("@/pages/dashboard/CheckoutPage"));
const OrdersPage = lazy(() => import("@/pages/dashboard/OrdersPage"));
const MyUsagePage = lazy(() => import("@/pages/dashboard/MyUsagePage"));
const AccountPage = lazy(() => import("@/pages/dashboard/AccountPage"));
const ResultsPage = lazy(() => import("@/pages/dashboard/ResultsPage"));
const ParentDashboard = lazy(() => import("@/pages/dashboard/ParentDashboard"));
const PageNotFound = lazy(() => import("@/pages/layout/PageNotFound"));
const TermsAndConditions = lazy(() => import("@/pages/legal/TermsAndConditions"));
const ReturnPolicy = lazy(() => import("@/pages/legal/ReturnPolicy"));
const PrivacyPolicy = lazy(() => import("@/pages/legal/PrivacyPolicy"));

export default function Router() {
  return (
    <BrowserRouter>
      <DevtoolsGuard />
      <ContentProtectionGuard />
      <TrackerBridge />
      <UiVersionProvider>
      {/* service paused: every route but the legal pages shows the paused page (components/SuspensionGate.tsx) */}
      <SuspensionGate>
      <LazyPages>
      <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route
          path="/login"
          element={
            <PendingGuard>
              <Login />
            </PendingGuard>
          }
        />
        <Route
          path="/register"
          element={
            <PendingGuard>
              <Register />
            </PendingGuard>
          }
        />
        <Route path="/pending-approval" element={<PendingApproval />} />
        <Route path="/terms" element={<TermsAndConditions />} />
        <Route path="/return-policy" element={<ReturnPolicy />} />
        <Route path="/privacy" element={<PrivacyPolicy />} />

        <Route
          path="/dashboard"
          element={
            <AuthGuard>
              <Dashboard />
            </AuthGuard>
          }
        />
        <Route
          path="/results"
          element={
            <AuthGuard>
              <ResultsPage />
            </AuthGuard>
          }
        />
        <Route
          path="/courses"
          element={
            <AuthGuard>
              <CoursesPage />
            </AuthGuard>
          }
        />
        <Route
          path="/courses/:courseId"
          element={
            <AuthGuard>
              <CourseDetail />
            </AuthGuard>
          }
        />
        <Route
          path="/courses/:courseId/modules/:moduleId"
          element={
            <AuthGuard>
              <ModuleDetail />
            </AuthGuard>
          }
        />
        <Route
          path="/courses/:courseId/lectures/:lectureId"
          element={
            <AuthGuard>
              <LecturePage />
            </AuthGuard>
          }
        />
        <Route
          path="/courses/:courseId/documents/:documentId"
          element={
            <AuthGuard>
              <DocumentPage />
            </AuthGuard>
          }
        />
        <Route
          path="/courses/:courseId/assessments/:assessmentId"
          element={
            <AuthGuard>
              <FeatureRoute feature="exams">
                <AssessmentPage />
              </FeatureRoute>
            </AuthGuard>
          }
        />

        <Route
          path="/cart"
          element={
            <FlagRoute flag="cart">
              <AuthGuard>
                <FeatureRoute feature="online_sales">
                  <CartPage />
                </FeatureRoute>
              </AuthGuard>
            </FlagRoute>
          }
        />
        <Route
          path="/checkout"
          element={
            <AuthGuard>
              <FeatureRoute feature="online_sales">
                <CheckoutPage />
              </FeatureRoute>
            </AuthGuard>
          }
        />
        <Route
          path="/orders"
          element={
            <AuthGuard>
              <FeatureRoute feature="online_sales">
                <OrdersPage />
              </FeatureRoute>
            </AuthGuard>
          }
        />

        <Route
          path="/my-usage"
          element={
            <AuthGuard>
              <FeatureRoute feature="ai_speaking">
                <MyUsagePage />
              </FeatureRoute>
            </AuthGuard>
          }
        />

        <Route
          path="/account"
          element={
            <AuthGuard>
              <AccountPage />
            </AuthGuard>
          }
        />

        <Route
          path="/parent-dashboard"
          element={
            <FlagRoute flag="parent_dashboard">
              <ParentGuard>
                <ParentDashboard />
              </ParentGuard>
            </FlagRoute>
          }
        />

        <Route path="*" element={<PageNotFound />} />
      </Routes>
      </Suspense>
      </LazyPages>
      </SuspensionGate>
      </UiVersionProvider>
    </BrowserRouter>
  );
}
