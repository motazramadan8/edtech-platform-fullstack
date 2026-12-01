// Business/contact details shown across the site (footer, legal pages, payment requirements).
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
  phone: BRAND.contact.phone,
  whatsapp: BRAND.contact.whatsapp,
  whatsappUrl: BRAND.contact.whatsapp ? `https://wa.me/${BRAND.contact.whatsapp.replace(/\D/g, "")}` : undefined,
  supportUrl: BRAND.supportUrl,
  social: Object.entries(BRAND.social).filter((entry): entry is [string, string] => Boolean(entry[1])),
  email: BRAND.contact.email,
  get address() {
    return en() ? BRAND.contact.addressEn ?? BRAND.contact.address : BRAND.contact.address;
  },
};
