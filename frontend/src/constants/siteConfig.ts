// Business details shown across the site. Phone, e-mail, address and WhatsApp: useContact() in lib/contact.ts.
// Values come from the white-label client config: clients/<VITE_CLIENT>/brand.ts
// Language-dependent fields are getters, so they follow the UI language at render time.
import { BRAND } from "@client/brand";
import { currentLanguage } from "@/i18n";

const en = () => currentLanguage() === "en";

export const SITE_CONFIG = {
  get legalName() {
    return en() ? BRAND.legalNameEn ?? BRAND.legalName : BRAND.legalName;
  },
  brandName: `${BRAND.name.primary} ${BRAND.name.accent}`,
  supportUrl: BRAND.supportUrl,
  social: Object.entries(BRAND.social).filter((entry): entry is [string, string] => Boolean(entry[1])),
};
