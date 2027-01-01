import { Link } from "react-router-dom";
import { PoweredByKhatwa } from "@/components/common/PoweredByKhatwa";
import { SocialLinks } from "@/components/common/SocialLinks";
import { useContact } from "@/lib/contact";
import { BRAND } from "@client/brand";
import { Wordmark } from "./primitives";

export function Footer() {
  const contact = useContact();
  const linkCls = "rounded-sm text-white/70 transition-colors hover:text-[var(--me-gold)]";
  return (
    <footer className="bg-[#2c030a] text-white">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-10 px-5 py-14 sm:px-8 md:flex-row md:items-start md:justify-between lg:px-12">
        <div>
          <Wordmark tone="gold" />
          <p className="mt-5 max-w-xs text-sm leading-relaxed text-white/60">
            Learn. Practice. Succeed. — English coaching for grammar, speaking and exams.
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-14 gap-y-3 text-sm">
          <Link to="/register" className={linkCls}>Book a free class</Link>
          <Link to="/terms" className={linkCls}>Terms &amp; conditions</Link>
          <Link to="/login" className={linkCls}>Student login</Link>
          <Link to="/return-policy" className={linkCls}>Return policy</Link>
          <Link to="/privacy" className={linkCls}>Privacy policy</Link>
        </nav>
        <address className="space-y-1 text-sm not-italic text-white/70">
          {contact.phone && <a href={`tel:${contact.phone.replace(/\s/g, "")}`} className={`block ${linkCls}`} dir="ltr">
            {contact.phone}
          </a>}
          {contact.email && <a href={`mailto:${contact.email}`} className={`block ${linkCls}`}>
            {contact.email}
          </a>}
          {contact.whatsappUrl && <a className={`block ${linkCls}`} href={contact.whatsappUrl}>WhatsApp</a>}
          <SocialLinks />
        </address>
      </div>
      <div className="overflow-hidden px-3" aria-hidden="true">
        <p
          data-footer-word
          className="me-pixel-headline select-none whitespace-nowrap text-center text-[11.5vw] leading-[0.85]"
          style={{ color: "rgba(245, 181, 46, 0.9)", textShadow: "none" }}
        >
          El-Saeed
        </p>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1280px] flex-col items-center gap-3 px-5 py-6 text-center sm:flex-row sm:justify-between sm:px-8 sm:text-start lg:px-12">
          <p className="text-xs text-white/50">© {BRAND.copy.rightsYear} Mahmoud El-Saeed. All rights reserved.</p>
          <PoweredByKhatwa />
        </div>
      </div>
    </footer>
  );
}
