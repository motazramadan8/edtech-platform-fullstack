import { Link } from "react-router-dom";
import type { Contact } from "@/lib/contact";
import type { ReactNode } from "react";
import { ActionLink, Wordmark, useLanding } from "./primitives";

/** `contact`: what the site shows (useContact); without it, the wizard's preview, the brand's own values as they were typed.
 * Nothing here may ask the server: the preview has none, and no store. */
export function Footer({ socialLinks, contact: shown, signature }: { socialLinks?: ReactNode; contact?: Contact; signature?: ReactNode }) {
  const { brand, content, ui, label } = useLanding();
  const linkCls = "sl-footer-link rounded-sm text-white/75 transition-colors hover:text-[var(--sl-accent)]";
  const legal = brand.meta.lang === "ar" ? brand.legalName : brand.legalNameEn ?? brand.legalName;
  const big = content.footer?.bigName ?? (brand.meta.lang === "ar" ? brand.legalName : brand.name.primary);
  const contact: Contact = shown ?? {
    ...brand.contact,
    whatsappUrl: brand.contact.whatsapp && `https://wa.me/${brand.contact.whatsapp.replace(/\D/g, "")}`,
  };
  const bigNameStyle = content.footer?.bigName ? "wrap-anywhere text-[9.75vw]" : "whitespace-nowrap text-[13vw]";
  return (
    <footer className="sl-footer text-white">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-10 px-5 py-14 sm:px-8 md:flex-row md:items-start md:justify-between lg:px-12">
        <div>
          <Wordmark light />
          {content.footer?.tagline && <p className="mt-5 max-w-xs text-sm leading-[1.8] text-white/70">{content.footer.tagline}</p>}
        </div>
        <nav aria-label={ui.footerLabel} className="grid grid-cols-2 gap-x-14 gap-y-3 text-sm">
          <ActionLink to={content.cta.href} className={linkCls}>{content.cta.label}</ActionLink>
          <Link to="/terms" className={linkCls}>{ui.terms}</Link>
          <Link to="/login" className={linkCls}>{ui.studentLogin}</Link>
          <Link to="/return-policy" className={linkCls}>{ui.returns}</Link>
          <Link to="/privacy" className={linkCls}>{ui.privacy}</Link>
        </nav>
        <address className="space-y-1 text-sm not-italic text-white/75">
          {contact.phone && <a href={`tel:${contact.phone.replace(/\s/g, "")}`} className={`block ${linkCls}`} dir="ltr">
            {contact.phone}
          </a>}
          {contact.email && <a href={`mailto:${contact.email}`} className={`block ${linkCls}`}>
            {contact.email}
          </a>}
          {contact.whatsappUrl && <a className={`block ${linkCls}`} href={contact.whatsappUrl}>WhatsApp</a>}
          {socialLinks}
        </address>
      </div>
      <div className="overflow-hidden px-3 pb-[2.2vw]" aria-hidden="true">
        <p data-footer-word dir="auto" className={`sl-footer-word sl-headline select-none text-center leading-[1.3] ${bigNameStyle}`}>
          {big}
        </p>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1280px] flex-col items-center gap-3 px-5 py-6 text-center sm:flex-row sm:justify-between sm:px-8 sm:text-start lg:px-12">
          <p className="text-xs text-white/65">© {brand.copy.rightsYear} {(legal || label).replace(/\.$/, "")}. {ui.rights}</p>
          {signature}
        </div>
      </div>
    </footer>
  );
}
