import { BrowserRouter, Routes, Route } from "react-router-dom";
import { FeatureRoute } from "@/components/FeatureRoute";
import LandingPage from "@client/Landing"; // client-specific marketing page (white-label)
import Login from "@/pages/auth/Login";
import Register from "@/pages/auth/Register";
import PendingApproval from "@/pages/auth/PendingApproval";
import Dashboard from "@/pages/dashboard/Dashboard";
import CoursesPage from "@/pages/dashboard/CoursesPage";
import CourseDetail from "@/pages/dashboard/CourseDetail";
import ModuleDetail from "@/pages/dashboard/ModuleDetail";
import LecturePage from "@/pages/dashboard/LecturePage";
import DocumentPage from "@/pages/dashboard/DocumentPage";
import AssessmentPage from "@/pages/dashboard/AssessmentPage";
import CartPage from "@/pages/dashboard/CartPage";
import CheckoutPage from "@/pages/dashboard/CheckoutPage";
import OrdersPage from "@/pages/dashboard/OrdersPage";
import AccountPage from "@/pages/dashboard/AccountPage";
import ResultsPage from "@/pages/dashboard/ResultsPage";
import ParentDashboard from "@/pages/dashboard/ParentDashboard";
import PageNotFound from "@/pages/layout/PageNotFound";
import TermsAndConditions from "@/pages/legal/TermsAndConditions";
import ReturnPolicy from "@/pages/legal/ReturnPolicy";
import PrivacyPolicy from "@/pages/legal/PrivacyPolicy";
import { PendingGuard } from "@/components/auth/PendingGuard";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { ParentGuard } from "@/components/auth/ParentGuard";
import { DevtoolsGuard } from "@/components/DevtoolsGuard";
import { ContentProtectionGuard } from "@/components/ContentProtectionGuard";
import { TrackerBridge } from "@/components/TrackerBridge";
import { FlagRoute } from "@/components/FlagRoute";
import { UiVersionProvider } from "@/components/UiVersionProvider";
import { SuspensionGate } from "@/components/SuspensionGate";

export default function Router() {
  return (
    <BrowserRouter>
      <DevtoolsGuard />
      <ContentProtectionGuard />
      <TrackerBridge />
      <UiVersionProvider>
      {/* service paused: every route but the legal pages shows the paused page (components/SuspensionGate.tsx) */}
      <SuspensionGate>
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
      </SuspensionGate>
      </UiVersionProvider>
    </BrowserRouter>
  );
}
