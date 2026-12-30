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
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { BRAND } from "@client/brand";
import { SocialLinks } from "@/components/common/SocialLinks";
import { PoweredByKhatwa } from "@/components/common/PoweredByKhatwa";
import { useContact } from "@/lib/contact";
import { hasSession as signedIn } from "@/lib/authSession";
import { useTheme } from "@/hooks/useTheme";
import { StandardLandingView } from "./StandardLandingView";
import { initLandingFx } from "./fx/initLandingFx";
import { parseLanding } from "./types";

const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function StandardLanding({ content: raw }: { content: unknown }) {
  const contact = useContact();
  const content = useMemo(() => parseLanding(raw), [raw]);
  const isPending = localStorage.getItem("pendingApproval") === "true";
  const redirect = signedIn() && !isPending;
  const rootRef = useRef<HTMLDivElement>(null);
  const { isDark, toggle } = useTheme();
  const [withLoader] = useState(() => !reducedMotion());
  const follow = content.theme === "follow";
  const dark = follow && isDark;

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
    <StandardLandingView
      brand={BRAND}
      content={content}
      dark={dark}
      onToggleTheme={toggle}
      rootRef={rootRef}
      effects
      withLoader={withLoader}
      socialLinks={<SocialLinks />}
      contact={contact}
      signature={<PoweredByKhatwa />}
    />
  );
}
