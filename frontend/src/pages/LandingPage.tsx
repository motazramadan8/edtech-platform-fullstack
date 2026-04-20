import { lazy, Suspense } from 'react';
import Navbar from '../components/landing/Navbar';
import HeroSection from '../components/landing/HeroSection';
import SkillsSection from '../components/landing/SkillsSection';
import WhyUsSection from '../components/landing/WhyUsSection';
import VocabSection from '../components/landing/VocabSection';
import LectureSection from '../components/landing/LectureSection';
import GradesSection from '../components/landing/GradesSection';
import CTASection from '../components/landing/CTASection';
import Footer from '../components/landing/Footer';
import NewYearModal from '../components/landing/NewYearModal';
import ErrorBoundary from '../components/ErrorBoundary';

// Lazy load heavy WebGL sections
const TargetSection = lazy(() => import('../components/landing/TargetSection'));
const HyperspeedSection = lazy(() => import('../components/landing/HyperspeedSection'));
const NewYearSection = lazy(() => import('../components/landing/NewYearSection'));

function SectionLoader() {
  return (
    <div className="flex items-center justify-center h-screen bg-[#021732]">
      <div className="w-8 h-8 border-2 border-[#9CCBE6] border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

export default function LandingPage() {
  return (
    <div className="bg-[#021732] min-h-screen" dir="rtl">
      <NewYearModal />
      <Navbar />
      <HeroSection />
      <SkillsSection />

      <Suspense fallback={<SectionLoader />}>
        <ErrorBoundary>
          <TargetSection />
        </ErrorBoundary>
      </Suspense>

      <WhyUsSection />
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

      <CTASection />
      <Footer />
    </div>
  );
}
