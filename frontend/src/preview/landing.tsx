import { useMemo, type MouseEvent } from "react";
import { StandardLandingView } from "../../../clients/_standard-landing/StandardLandingView";
import { parseLanding, type Roles } from "../../../clients/_standard-landing/types";
import { ink, mix, onColor, NEAR_BLACK, WHITE } from "../../../clients/brand-colors";
import { displayName, type BrandConfig } from "../../../clients/brand.types";
import { Signature } from "@/components/common/PoweredByKhatwa";
import { KHATWA_SIGNATURE_VARIANT } from "@/constants/khatwa";
import sample from "virtual:preview-landing";
import portrait from "virtual:preview-portrait";

const sampleContent = parseLanding(sample);

function brandedRoles(roles: Roles, { primary, secondary, accent }: BrandConfig["colors"], dark: boolean): Roles {
  return {
    ...roles,
    brand: ink(primary, [WHITE], NEAR_BLACK).value,
    brandText: ink(primary, [roles.surface, roles.surfaceAlt], dark ? WHITE : NEAR_BLACK).value,
    deep: ink(mix(secondary, roles.deep, 0.72), [WHITE], NEAR_BLACK).value,
    accent,
    onAccent: onColor(accent),
  };
}

function blockNavigation(event: MouseEvent<HTMLDivElement>) {
  if (event.target instanceof Element && event.target.closest("a")) event.preventDefault();
}

export function LandingPreview({ brand, dark }: { brand: BrandConfig; dark: boolean }) {
  const content = useMemo(() => {
    const label = brand.meta.lang === "ar" ? brand.legalName : displayName(brand);
    return {
      ...sampleContent,
      brand: { navName: label },
      hero: { ...sampleContent.hero, portrait: { ...sampleContent.hero.portrait, src: portrait, fallback: undefined } },
      palette: {
        light: brandedRoles(sampleContent.palette.light, brand.colors, false),
        dark: brandedRoles(sampleContent.palette.dark!, brand.colors, true),
      },
      sections: sampleContent.sections.map((section) => section.id === "why"
        ? { ...section, kicker: `Why ${label}` } : section),
    };
  }, [brand]);

  return (
    <div className="preview-landing" onClickCapture={blockNavigation} onAuxClickCapture={blockNavigation}>
      <StandardLandingView brand={brand} content={content} dark={dark} signature={<Signature variant={KHATWA_SIGNATURE_VARIANT} />} />
    </div>
  );
}
