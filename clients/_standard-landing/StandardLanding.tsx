/**
 * The standard landing page: one design for every client, driven only by the client's brand (`@client/brand`:
 * name, contact, fonts, language and direction) and its landing.json (clients/landing.schema.json, edtech-landing/1:
 * colours, copy, photo, sections). clients/<slug>/Landing.tsx is a one-liner that renders it.
 *
 * Works right to left (Arabic) and left to right (English). Motion: GSAP + Lenis via fx/initLandingFx (static for
 * prefers-reduced-motion). Effects never blank the page: the only canvas (PixelField) sits in an error boundary and
 * bails out when no 2D context exists, initLandingFx runs in a try/catch, and nothing here needs WebGL.
 * Names no client: everything client-specific arrives through BRAND and `content`.
 */
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Navigate } from "react-router-dom";
import { MotionConfig } from "motion/react";
import { BRAND } from "@client/brand";
import { hasSession as signedIn } from "@/lib/authSession";
import { useTheme } from "@/hooks/useTheme";
import { LandingProvider, makeCtx } from "./primitives";
import { Navbar } from "./Navbar";
import { Hero } from "./Hero";
import { Marquee } from "./Marquee";
import { Finale, Sections } from "./Sections";
import { Footer } from "./Footer";
import { Cursor, Loader, ProgressBar } from "./fx/Chrome";
import { initLandingFx } from "./fx/initLandingFx";
import { parseLanding, type Roles } from "./types";
import "./landing.css";

const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The palette roles and the brand fonts as the CSS variables landing.css builds on. */
function cssVars(roles: Roles): CSSProperties {
  return {
    "--sl-brand": roles.brand,
    "--sl-brand-text": roles.brandText,
    "--sl-deep": roles.deep,
    "--sl-accent": roles.accent,
    "--sl-on-accent": roles.onAccent,
    "--sl-surface": roles.surface,
    "--sl-surface-alt": roles.surfaceAlt,
    "--sl-ink": roles.ink,
    "--sl-body": roles.body,
    "--sl-font-body": BRAND.fonts.body,
    "--sl-font-display": BRAND.fonts.display,
  } as CSSProperties;
}

export function StandardLanding({ content: raw }: { content: unknown }) {
  const content = useMemo(() => parseLanding(raw), [raw]);
  const ctx = useMemo(() => makeCtx(content), [content]);
  const isPending = localStorage.getItem("pendingApproval") === "true";
  const redirect = signedIn() && !isPending;
  const rootRef = useRef<HTMLDivElement>(null);
  const { isDark, toggle } = useTheme();
  const [withLoader] = useState(() => !reducedMotion());
  const follow = content.theme === "follow";
  const dark = follow && isDark;
  const roles = (dark && content.palette.dark) || content.palette.light;

  // theme "light": the page keeps its own light palette, so it leaves the app's dark mode while it is shown.
  useLayoutEffect(() => {
    if (redirect || follow) return;
    const html = document.documentElement;
    const hadDark = html.classList.contains("dark");
    html.classList.remove("dark");
    return () => {
      if (hadDark) html.classList.add("dark");
    };
  }, [redirect, follow]);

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
    <LandingProvider value={ctx}>
      <MotionConfig reducedMotion="user">
        <div
          ref={rootRef}
          className="sl-landing min-h-screen"
          dir={BRAND.meta.dir}
          lang={BRAND.meta.lang}
          data-theme={dark ? "dark" : "light"}
          style={cssVars(roles)}
        >
          {withLoader && <Loader />}
          <ProgressBar />
          <Cursor />
          <Navbar isDark={dark} onToggleTheme={toggle} />
          <main>
            <Hero />
            <Marquee />
            <Sections />
            <Finale />
          </main>
          <Footer />
        </div>
      </MotionConfig>
    </LandingProvider>
  );
}
