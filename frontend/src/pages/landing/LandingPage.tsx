import { lazy, Suspense } from "react";
import { useTheme } from "@/hooks/useTheme";
import { useFlag } from "@/lib/flags";
import { Navigate } from "react-router-dom";
import Navbar from "@/components/landing/Navbar";
import HeroSection from "@/components/landing/HeroSection";
// import SkillsSection from "@/components/landing/SkillsSection";
// import VocabSection from "@/components/landing/VocabSection";
import LectureSection from "@/components/landing/LectureSection";
import GradesSection from "@/components/landing/GradesSection";
// import CTASection from "@/components/landing/CTASection";
import Footer from "@/components/landing/Footer";
import NewYearModal from "@/components/landing/NewYearModal";
import ErrorBoundary from "@/components/ErrorBoundary";
import { SectionLoader } from "@/components/landing/SectionLoader";
import { hasSession as signedIn } from '@/lib/authSession'

// Lazy load heavy WebGL + canvas sections
// const TargetSection = lazy(() => import("@/components/landing/TargetSection"));
// const HyperspeedSection = lazy(
//   () => import("@/components/landing/HyperspeedSection"),
// );
const NewYearSection = lazy(
  () => import("@/components/landing/NewYearSection"),
);
const GlobeSection = lazy(() => import("@/components/landing/GlobeSection"));

export default function LandingPage() {
  const hasSession = signedIn();
  const isPending = localStorage.getItem("pendingApproval") === "true";
  const { isDark, toggle } = useTheme();
  const newYearPromo = useFlag("landing_new_year_promo");

  if (hasSession && !isPending) return <Navigate to="/dashboard" replace />;

  return (
    <div
      className={`${isDark ? "dark" : ""} min-h-screen`}
      style={{ background: "var(--lp-bg)", transition: "background 0.4s ease" }}
    >
      {newYearPromo && <NewYearModal />}
      <Navbar isDark={isDark} onToggleTheme={toggle} />
      <HeroSection />

      <GradesSection isDark={isDark} />

      <Suspense fallback={<SectionLoader />}>
        <ErrorBoundary>
          <GlobeSection isDark={isDark} />
        </ErrorBoundary>
      </Suspense>

      {/* <SkillsSection /> */}

      {/* <Suspense fallback={<SectionLoader />}>
        <ErrorBoundary>
          <TargetSection />
        </ErrorBoundary>
      </Suspense> */}

      {/* <VocabSection /> */}

      <LectureSection />

      {/* <Suspense fallback={<SectionLoader />}>
        <ErrorBoundary>
          <HyperspeedSection />
        </ErrorBoundary>
      </Suspense> */}

      {newYearPromo && (
        <Suspense fallback={<SectionLoader />}>
          <ErrorBoundary>
            <NewYearSection />
          </ErrorBoundary>
        </Suspense>
      )}

      {/* <CTASection /> */}
      <Footer />
    </div>
  );
}
