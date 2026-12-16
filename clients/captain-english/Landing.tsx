/**
 * Awaad English — bespoke marketing landing page (Arabic, RTL, light and dark).
 * Same design language as the other bespoke client landing; own code, copy and palette.
 * The LMS app behind it (auth, dashboard) is shared with every client; only this page and brand.ts differ.
 * Motion: GSAP + Lenis via landing/fx/initLandingFx (static for prefers-reduced-motion).
 * Effects never blank the page: the only canvas (PixelField) sits in an error boundary and bails out
 * when no 2D context exists; initLandingFx is wrapped in try/catch below.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { MotionConfig } from "motion/react";
import { hasSession as signedIn } from "@/lib/authSession";
import { useTheme } from "@/hooks/useTheme";
import { Navbar } from "./landing/Navbar";
import { Hero } from "./landing/Hero";
import { Marquee } from "./landing/Marquee";
import { FinalCta, Grades, NextChapter, WhatChanges } from "./landing/Sections";
import { Footer } from "./landing/Footer";
import { Cursor, Loader, ProgressBar } from "./landing/fx/Chrome";
import { initLandingFx } from "./landing/fx/initLandingFx";
import "./landing/landing.css";

export default function Landing() {
  const isPending = localStorage.getItem("pendingApproval") === "true";
  const redirect = signedIn() && !isPending;
  const rootRef = useRef<HTMLDivElement>(null);
  const { isDark, toggle } = useTheme();
  const [withLoader] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  useLayoutEffect(() => {
    if (redirect || !rootRef.current) return;
    try {
      return initLandingFx(rootRef.current);
    } catch (e) {
      // Motion is decoration: if it cannot start, show the static page.
      console.warn("Landing effects disabled:", e);
      const loader = rootRef.current.querySelector<HTMLElement>("[data-loader]");
      if (loader) loader.style.display = "none";
    }
  }, [redirect]);

  if (redirect) return <Navigate to="/dashboard" replace />;

  return (
    <MotionConfig reducedMotion="user">
      <div ref={rootRef} className="aw-landing min-h-screen" dir="rtl" lang="ar" data-theme={isDark ? "dark" : "light"}>
        {withLoader && <Loader />}
        <ProgressBar />
        <Cursor />
        <Navbar isDark={isDark} onToggleTheme={toggle} />
        <main>
          <Hero />
          <Marquee />
          <WhatChanges />
          <NextChapter />
          <Grades />
          <FinalCta />
        </main>
        <Footer />
      </div>
    </MotionConfig>
  );
}
