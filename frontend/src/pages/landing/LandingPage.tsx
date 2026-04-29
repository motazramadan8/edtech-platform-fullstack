import { lazy, Suspense } from "react";
import { Navigate } from "react-router-dom";
import Navbar from "@/components/landing/Navbar";
import HeroSection from "@/components/landing/HeroSection";
import SkillsSection from "@/components/landing/SkillsSection";
import VocabSection from "@/components/landing/VocabSection";
import LectureSection from "@/components/landing/LectureSection";
import GradesSection from "@/components/landing/GradesSection";
import CTASection from "@/components/landing/CTASection";
import Footer from "@/components/landing/Footer";
import NewYearModal from "@/components/landing/NewYearModal";
import ErrorBoundary from "@/components/ErrorBoundary";
import { SectionLoader } from "@/components/landing/SectionLoader";

// Lazy load heavy WebGL + canvas sections
const TargetSection = lazy(() => import("@/components/landing/TargetSection"));
const HyperspeedSection = lazy(
  () => import("@/components/landing/HyperspeedSection"),
);
const NewYearSection = lazy(
  () => import("@/components/landing/NewYearSection"),
);
const GlobeSection = lazy(
  () => import("@/components/landing/GlobeSection"),
);

export default function LandingPage() {
  const hasSession = !!localStorage.getItem('refreshToken')
  const isPending = localStorage.getItem('pendingApproval') === 'true'

  if (hasSession && !isPending) return <Navigate to="/dashboard" replace />

  return (
    <div className="dark bg-chosen-blue min-h-screen" dir="rtl">
      <NewYearModal />
      <Navbar />
      <HeroSection />
      <SkillsSection />

      <Suspense fallback={<SectionLoader />}>
        <ErrorBoundary>
          <TargetSection />
        </ErrorBoundary>
      </Suspense>

      <VocabSection />
      <LectureSection />

      <Suspense fallback={<SectionLoader />}>
        <ErrorBoundary>
          <HyperspeedSection />
        </ErrorBoundary>
      </Suspense>

      <GradesSection />

      <Suspense fallback={<SectionLoader />}>
        <ErrorBoundary>
          <NewYearSection />
        </ErrorBoundary>
      </Suspense>

      <Suspense fallback={<SectionLoader />}>
        <ErrorBoundary>
          <GlobeSection />
        </ErrorBoundary>
      </Suspense>

      <CTASection />
      <Footer />
    </div>
  );
}
