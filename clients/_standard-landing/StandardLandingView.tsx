import { useMemo, type CSSProperties, type ReactNode, type Ref } from "react";
import { MotionConfig } from "motion/react";
import type { BrandConfig } from "../brand.types";
import { LandingProvider, makeCtx } from "./primitives";
import { Navbar } from "./Navbar";
import { Hero } from "./Hero";
import { Marquee } from "./Marquee";
import { Finale, Sections } from "./Sections";
import type { Contact } from "@/lib/contact";
import { Footer } from "./Footer";
import { Cursor, Loader, ProgressBar } from "./fx/Chrome";
import type { LandingContent, Roles } from "./types";
import "./landing.css";

function cssVars(roles: Roles, fonts: BrandConfig["fonts"]): CSSProperties {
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
    "--sl-font-body": fonts.body,
    "--sl-font-display": fonts.display,
  } as CSSProperties;
}

/** The standard landing markup, driven by brand data and the host's theme. */
export function StandardLandingView({
  brand, content, dark, onToggleTheme, rootRef, effects = false, withLoader = false, socialLinks, contact, signature,
}: {
  brand: BrandConfig;
  content: LandingContent;
  dark: boolean;
  onToggleTheme?: () => void;
  rootRef?: Ref<HTMLDivElement>;
  effects?: boolean;
  withLoader?: boolean;
  socialLinks?: ReactNode;
  contact?: Contact;
  /** the "Powered by Khatwa" line */
  signature?: ReactNode;
}) {
  const ctx = useMemo(() => makeCtx(content, brand, effects), [content, brand, effects]);
  const roles = (dark && content.palette.dark) || content.palette.light;

  return (
    <LandingProvider value={ctx}>
      <MotionConfig reducedMotion={effects ? "user" : "always"}>
        <div
          ref={rootRef}
          className="sl-landing min-h-screen"
          dir={brand.meta.dir}
          lang={brand.meta.lang}
          data-theme={dark ? "dark" : "light"}
          style={cssVars(roles, brand.fonts)}
        >
          {withLoader && <Loader />}
          {effects && <><ProgressBar /><Cursor /></>}
          <Navbar isDark={dark} onToggleTheme={onToggleTheme} />
          <main>
            <Hero />
            <Marquee />
            <Sections />
            <Finale />
          </main>
          <Footer socialLinks={socialLinks} contact={contact} signature={signature} />
        </div>
      </MotionConfig>
    </LandingProvider>
  );
}
