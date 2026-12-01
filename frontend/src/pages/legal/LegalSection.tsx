import { useTranslation } from "react-i18next";
import { SITE_CONFIG } from "@/constants/siteConfig";
import { SocialLinks } from "@/components/common/SocialLinks";
import type { ReactNode } from "react";

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="font-display font-bold text-lg sm:text-xl mb-2" style={{ color: "var(--lp-text-h)" }}>
        {title}
      </h2>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export function ContactList({ phone, email, address, labels }: {
  phone: string; email: string; address: string;
  labels: { phone: string; email: string; address: string };
}) {
  const { t } = useTranslation();
  return (
    <ul className="list-disc ps-5 space-y-1">
      <li>{labels.phone} <span dir="ltr">{phone}</span></li>
      <li>{labels.email} {email}</li>
      <li>{labels.address} {address}</li>
      {SITE_CONFIG.whatsappUrl && (
        <li><a href={SITE_CONFIG.whatsappUrl}>{t("contactLinks.whatsapp")} <span dir="ltr">{SITE_CONFIG.whatsapp}</span></a></li>
      )}
      {SITE_CONFIG.supportUrl && <li><a href={SITE_CONFIG.supportUrl}>{t("contactLinks.support")}</a></li>}
      {SITE_CONFIG.social.length > 0 && <li>{t("contactLinks.social")} <SocialLinks /></li>}
    </ul>
  );
}
