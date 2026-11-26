/**
 * Mahmoud El-Saeed — bespoke marketing landing page (English, LTR).
 * The LMS app behind it (auth, dashboard) is shared with every client; only this page and brand.ts differ.
 * Motion: GSAP + Lenis via landing/fx/initLandingFx (static for prefers-reduced-motion).
 */
import { useLayoutEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { MotionConfig } from "motion/react";
import { Navbar } from "./landing/Navbar";
import { Hero } from "./landing/Hero";
import { Marquee } from "./landing/Marquee";
import { FinalCta, NextChapter, Testimonials, WhatChanges } from "./landing/Sections";
import { Footer } from "./landing/Footer";
import { Cursor, Loader, ProgressBar } from "./landing/fx/Chrome";
import { initLandingFx } from "./landing/fx/initLandingFx";
import "./landing/landing.css";

export default function Landing() {
  const hasSession = !!localStorage.getItem("refreshToken");
  const isPending = localStorage.getItem("pendingApproval") === "true";
  const redirect = hasSession && !isPending;
  const rootRef = useRef<HTMLDivElement>(null);
  const [withLoader] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  useLayoutEffect(() => {
    if (redirect || !rootRef.current) return;
    // The app shell defaults to dark mode; this page has its own fixed light palette.
    const html = document.documentElement;
    const hadDark = html.classList.contains("dark");
    html.classList.remove("dark");
    const dispose = initLandingFx(rootRef.current);
    return () => {
      dispose();
      if (hadDark) html.classList.add("dark");
    };
  }, [redirect]);

  if (redirect) return <Navigate to="/dashboard" replace />;

  return (
    <MotionConfig reducedMotion="user">
      <div ref={rootRef} className="me-landing min-h-screen" dir="ltr" lang="en">
        {withLoader && <Loader />}
        <ProgressBar />
        <Cursor />
        <Navbar />
        <main>
          <Hero />
          <Marquee />
          <WhatChanges />
          <NextChapter />
          <Testimonials />
          <FinalCta />
        </main>
        <Footer />
      </div>
    </MotionConfig>
  );
}
