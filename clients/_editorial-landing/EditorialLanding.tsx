/**
 * The editorial landing: a portrait-led page with a pixel headline, a crossing marquee and scroll-driven motion. One
 * design for any client, driven by the client's brand (`@client/brand`: name, contact) and its landing.json with
 * `template: "editorial/1"` (clients/landing.editorial.schema.json: colours, copy in Arabic and English, photo,
 * sections; a section left out of the file is not shown). clients/<slug>/Landing.tsx is a one-liner that renders it.
 *
 * The page keeps its own light palette in both app themes. Motion: GSAP + Lenis via fx/initLandingFx (static for
 * prefers-reduced-motion). Effects never blank the page: the only canvas (PixelField) sits in an error boundary and bails
 * out when no 2D context exists, initLandingFx runs in a try/catch, and nothing here needs WebGL.
 * Names no client: everything client-specific arrives through BRAND and `content`.
 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { BRAND } from "@client/brand";
import { PoweredByKhatwa } from "@/components/common/PoweredByKhatwa";
import { SocialLinks } from "@/components/common/SocialLinks";
import { currentLanguage } from "@/i18n";
import { hasSession as signedIn } from "@/lib/authSession";
import { EditorialLandingView } from "./EditorialLandingView";
import { initLandingFx } from "./fx/initLandingFx";
import { parseEditorial } from "./types";

const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const { phone, email, whatsapp } = BRAND.contact;
const CONTACT = { phone, email, whatsappUrl: whatsapp && `https://wa.me/${whatsapp.replace(/\D/g, "")}` };

export function EditorialLanding({ content: raw }: { content: unknown }) {
  const language = currentLanguage(); // the page has no language switch: the visitor's choice is already made
  const content = useMemo(() => parseEditorial(raw, language), [raw, language]);
  const isPending = localStorage.getItem("pendingApproval") === "true";
  const redirect = signedIn() && !isPending;
  const rootRef = useRef<HTMLDivElement>(null);
  const [withLoader] = useState(() => !reducedMotion());

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (redirect || !root) return;
    // The app shell defaults to dark mode; this page has its own fixed light palette.
    const html = document.documentElement;
    const hadDark = html.classList.contains("dark");
    html.classList.remove("dark");
    let dispose = () => {};
    try {
      dispose = initLandingFx(root);
    } catch (e) {
      // Motion is decoration: if it cannot start, show the static page.
      console.warn("Landing effects disabled:", e);
      const loader = root.querySelector<HTMLElement>("[data-loader]");
      if (loader) loader.style.display = "none";
    }
    return () => {
      dispose();
      if (hadDark) html.classList.add("dark");
    };
  }, [redirect]);

  if (redirect) return <Navigate to="/dashboard" replace />;

  return (
    <EditorialLandingView
      brand={BRAND}
      content={content}
      contact={CONTACT}
      rootRef={rootRef}
      effects
      withLoader={withLoader}
      socialLinks={<SocialLinks />}
      signature={<PoweredByKhatwa />}
    />
  );
}
