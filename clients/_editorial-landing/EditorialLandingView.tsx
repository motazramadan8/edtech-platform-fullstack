import { useMemo, type CSSProperties, type ReactNode, type Ref } from "react";
import { MotionConfig } from "motion/react";
import type { BrandConfig } from "../brand.types";
import { colourVars } from "./colours";
import { EditorialProvider, makeCtx } from "./primitives";
import { Navbar } from "./Navbar";
import { Hero } from "./Hero";
import { Marquee } from "./Marquee";
import { FinalCta, NextChapter, Testimonials, WhatChanges } from "./Sections";
import { Footer, type ShownContact } from "./Footer";
import { Cursor, Loader, ProgressBar } from "./fx/Chrome";
import type { EditorialContent } from "./types";
import "./landing.css";

/** The design's own typefaces have no Arabic letters, so an Arabic page is set in the client's fonts. */
function arabicFonts(fonts: BrandConfig["fonts"]): CSSProperties {
  return { "--ed-serif": fonts.display, "--ed-sans": fonts.body, "--ed-pixel": fonts.display } as CSSProperties;
}

/** The editorial landing's markup, driven by its content, the brand and what the page around it passes in. */
export function EditorialLandingView({
  brand, content, contact, rootRef, effects = false, withLoader = false, socialLinks, signature,
}: {
  brand: BrandConfig;
  content: EditorialContent;
  contact: ShownContact;
  rootRef?: Ref<HTMLDivElement>;
  effects?: boolean;
  withLoader?: boolean;
  socialLinks?: ReactNode;
  /** the "Powered by" line */
  signature?: ReactNode;
}) {
  const ctx = useMemo(() => makeCtx(content, brand, effects), [content, brand, effects]);
  return (
    <EditorialProvider value={ctx}>
      <MotionConfig reducedMotion={effects ? "user" : "always"}>
        <div
          ref={rootRef}
          className="ed-landing min-h-screen"
          dir={ctx.rtl ? "rtl" : "ltr"}
          lang={content.lang}
          style={{ ...colourVars(ctx.colours), ...(ctx.rtl ? arabicFonts(brand.fonts) : {}) }}
        >
          {withLoader && <Loader />}
          {effects && <><ProgressBar /><Cursor /></>}
          <Navbar />
          <main>
            <Hero />
            <Marquee />
            <WhatChanges />
            <NextChapter />
            <Testimonials />
            <FinalCta />
          </main>
          <Footer contact={contact} socialLinks={socialLinks} signature={signature} />
        </div>
      </MotionConfig>
    </EditorialProvider>
  );
}
