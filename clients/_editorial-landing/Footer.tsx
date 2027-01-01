import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { rgba } from "./colours";
import { Wordmark, useEditorial } from "./primitives";

/** What the footer shows of the client's contact details; a missing one leaves its line out. */
export interface ShownContact {
  phone?: string;
  email?: string;
  whatsappUrl?: string;
}

/** The widest name that fits one line at the design's size; a longer one is set smaller. */
const BIG_NAME_LETTERS = 8;

/** `contact`, `socialLinks` and `signature` come from the page around it: nothing here asks the server or the content file. */
export function Footer({ contact, socialLinks, signature }: { contact: ShownContact; socialLinks?: ReactNode; signature?: ReactNode }) {
  const { content: { cta, footer }, brand, colours, ui, label, nameLines, rtl } = useEditorial();
  const linkCls = "rounded-sm text-white/70 transition-colors hover:text-[var(--ed-accent)]";
  const bigName = footer.bigName ?? nameLines[nameLines.length - 1];
  const letters = Array.from(bigName).length;
  return (
    <footer className="bg-[var(--ed-footer)] text-white">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-10 px-5 py-14 sm:px-8 md:flex-row md:items-start md:justify-between lg:px-12">
        <div>
          <Wordmark tone="dark" />
          {footer.tagline && <p className="mt-5 max-w-xs text-sm leading-relaxed text-white/60">
            {footer.tagline}
          </p>}
        </div>
        <nav aria-label={ui.footerLabel} className="grid grid-cols-2 gap-x-14 gap-y-3 text-sm">
          <Link to={cta.href} className={linkCls}>{cta.footerLabel}</Link>
          <Link to="/terms" className={linkCls}>{ui.terms}</Link>
          <Link to="/login" className={linkCls}>{ui.studentLogin}</Link>
          <Link to="/return-policy" className={linkCls}>{ui.returns}</Link>
          <Link to="/privacy" className={linkCls}>{ui.privacy}</Link>
        </nav>
        <address className="space-y-1 text-sm not-italic text-white/70">
          {contact.phone && <a href={`tel:${contact.phone.replace(/\s/g, "")}`} className={`block ${rtl ? "text-right " : ""}${linkCls}`} dir="ltr">
            {contact.phone}
          </a>}
          {contact.email && <a href={`mailto:${contact.email}`} className={`block ${linkCls}`}>
            {contact.email}
          </a>}
          {contact.whatsappUrl && <a className={`block ${linkCls}`} href={contact.whatsappUrl}>{ui.whatsapp}</a>}
          {socialLinks}
        </address>
      </div>
      <div className="overflow-hidden px-3" aria-hidden="true">
        <p
          data-footer-word
          className="ed-pixel-headline select-none whitespace-nowrap text-center text-[11.5vw] leading-[0.85]"
          style={{
            color: rgba(colours.accent, 0.9, ", "),
            textShadow: "none",
            ...(letters > BIG_NAME_LETTERS ? { fontSize: `${((11.5 * BIG_NAME_LETTERS) / letters).toFixed(2)}vw` } : {}),
          }}
        >
          {bigName}
        </p>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1280px] flex-col items-center gap-3 px-5 py-6 text-center sm:flex-row sm:justify-between sm:px-8 sm:text-start lg:px-12">
          <p className="text-xs text-white/50">© {brand.copy.rightsYear}{` ${label}. ${ui.rights}`}</p>
          {signature}
        </div>
      </div>
    </footer>
  );
}
