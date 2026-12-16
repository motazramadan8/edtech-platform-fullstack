import { Link } from "react-router-dom";
import { SocialLinks } from "@/components/common/SocialLinks";
import { SITE_CONFIG } from "@/constants/siteConfig";
import { BRAND } from "@client/brand";
import { Wordmark } from "./primitives";

export function Footer() {
  const linkCls = "rounded-sm text-white/75 transition-colors hover:text-[#e8b84b]";
  return (
    <footer className="bg-[var(--aw-footer)] text-white">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-10 px-5 py-14 sm:px-8 md:flex-row md:items-start md:justify-between lg:px-12">
        <div>
          <Wordmark tone="light" />
          <p className="mt-5 max-w-xs text-sm leading-[1.9] text-white/70">
            تعلّم الإنجليزي بطريقة مختلفة مع منصة متكاملة لطلاب الثانوية العامة في مصر.
          </p>
        </div>
        <nav aria-label="روابط مهمة" className="grid grid-cols-2 gap-x-14 gap-y-3 text-sm">
          <Link to="/register" className={linkCls}>سجّل مجاناً الآن</Link>
          <Link to="/terms" className={linkCls}>الشروط والأحكام</Link>
          <Link to="/login" className={linkCls}>دخول الطلاب</Link>
          <Link to="/return-policy" className={linkCls}>سياسة الاسترجاع</Link>
          <Link to="/privacy" className={linkCls}>سياسة الخصوصية</Link>
        </nav>
        <address className="space-y-1 text-sm not-italic text-white/75">
          <a href={`tel:${BRAND.contact.phone.replace(/\s/g, "")}`} className={`block ${linkCls}`} dir="ltr">
            {BRAND.contact.phone}
          </a>
          <a href={`mailto:${BRAND.contact.email}`} className={`block ${linkCls}`}>
            {BRAND.contact.email}
          </a>
          {SITE_CONFIG.whatsappUrl && <a className={`block ${linkCls}`} href={SITE_CONFIG.whatsappUrl}>واتساب</a>}
          <SocialLinks />
        </address>
      </div>
      <div className="overflow-hidden px-3" aria-hidden="true">
        <p
          data-footer-word
          className="aw-pixel-headline select-none whitespace-nowrap text-center text-[15vw] leading-[1.3]"
          style={{ color: "#d9ae4c", textShadow: "none" }}
        >
          {BRAND.legalName}
        </p>
      </div>
      <div className="border-t border-white/10 py-6 text-center text-xs text-white/65">
        © {BRAND.copy.rightsYear} {BRAND.legalName}. جميع الحقوق محفوظة.
      </div>
    </footer>
  );
}
