import { useTranslation } from "react-i18next";
import { SITE_CONFIG } from "@/constants/siteConfig";
import type { Contact } from "@/lib/contact";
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

export function ContactList({ contact, labels }: {
  contact: Contact;
  labels: { phone: string; email: string; address: string };
}) {
  const { t } = useTranslation();
  return (
    <ul className="list-disc ps-5 space-y-1">
      {contact.phone && <li>{labels.phone} <span dir="ltr">{contact.phone}</span></li>}
      {contact.email && <li>{labels.email} {contact.email}</li>}
      {contact.address && <li>{labels.address} {contact.address}</li>}
      {contact.whatsappUrl && (
        <li><a href={contact.whatsappUrl}>{t("contactLinks.whatsapp")} <span dir="ltr">{contact.whatsapp}</span></a></li>
      )}
      {SITE_CONFIG.supportUrl && <li><a href={SITE_CONFIG.supportUrl}>{t("contactLinks.support")}</a></li>}
      {SITE_CONFIG.social.length > 0 && <li>{t("contactLinks.social")} <SocialLinks /></li>}
    </ul>
  );
}
