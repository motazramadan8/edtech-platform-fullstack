// Business/contact details shown across the site (footer, legal pages, payment requirements).
// Values come from the white-label client config: clients/<VITE_CLIENT>/brand.ts
import { BRAND } from "@client/brand";

export const SITE_CONFIG = {
  legalName: BRAND.legalName,
  brandName: `${BRAND.name.primary} ${BRAND.name.accent}`,
  phone: BRAND.contact.phone,
  email: BRAND.contact.email,
  address: BRAND.contact.address,
};
