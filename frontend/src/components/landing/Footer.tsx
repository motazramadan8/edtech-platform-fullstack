import { Link } from "react-router-dom";
import { PoweredByKhatwa } from "@/components/common/PoweredByKhatwa";
import { SITE_CONFIG } from "@/constants/siteConfig";
import { useTheme } from "@/hooks/useTheme";
import { useTranslation } from "react-i18next";

const socialLinks = [
  {
    label: "YouTube",
    href: "#",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
      </svg>
    ),
  },
  {
    label: "Facebook",
    href: "#",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
      </svg>
    ),
  },
  {
    label: "Instagram",
    href: "#",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
      </svg>
    ),
  },
  {
    label: "TikTok",
    href: "#",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/>
      </svg>
    ),
  },
];

const links = [
  { label: "landing.footer.about", href: "#" },
  { label: "landing.footer.terms", href: "/terms" },
  { label: "legal.links.privacy", href: "/privacy" },
  { label: "landing.footer.returns", href: "/return-policy" },
];

export default function Footer() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  return (
    <footer className="relative py-14 px-4 overflow-hidden" style={{ background: "var(--lp-bg-footer)", transition: 'background 0.4s ease' }}>
      {/* Gold top rule */}
      <div
        className="absolute top-0 end-0 start-0 h-px"
        style={{ background: 'linear-gradient(90deg, transparent 5%, rgba(201,146,42,0.25) 50%, transparent 95%)' }}
      />

      {/* Ambient glow */}
      <div
        className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[500px] h-[200px] pointer-events-none"
        style={{ background: "radial-gradient(ellipse at bottom, rgba(25,78,107,0.07) 0%, transparent 70%)" }}
      />

      <div className="max-w-6xl mx-auto relative z-10">
        {/* Main footer grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-10 mb-10">
          {/* Brand */}
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <img src="/logos/iconmark.png" alt="Captain English" className="h-10 w-10 object-contain" />
              <div>
                <div className="font-display font-bold text-base" style={{ color: 'var(--lp-text-h)' }}>
                  Captain <span className="text-gold">English</span>
                </div>
                <div className="text-xs mt-0.5" style={{ color: 'var(--lp-text-muted)' }}>{t('landing.footer.tagline')}</div>
              </div>
            </div>
            <p className="text-xs leading-relaxed max-w-xs" style={{ color: 'var(--lp-text-muted)' }}>
              {t('landing.footer.about_text')}
            </p>
          </div>

          {/* Links */}
          <div className="flex flex-col gap-3">
            <div className="text-xs font-bold tracking-widest uppercase mb-1" style={{ color: 'var(--lp-text-muted)' }}>{t('landing.footer.links')}</div>
            {links.map((link) =>
              link.href.startsWith("/") ? (
                <Link
                  key={link.href + link.label}
                  to={link.href}
                  className="text-sm hover:text-gold transition-colors duration-200 w-fit cursor-pointer"
                  style={{ color: 'var(--lp-text-body)' }}
                >
                  {t(link.label)}
                </Link>
              ) : (
                <a
                  key={link.href + link.label}
                  href={link.href}
                  className="text-sm hover:text-gold transition-colors duration-200 w-fit cursor-pointer"
                  style={{ color: 'var(--lp-text-body)' }}
                >
                  {t(link.label)}
                </a>
              )
            )}
          </div>

          {/* Contact */}
          <div className="flex flex-col gap-3">
            <div className="text-xs font-bold tracking-widest uppercase mb-1" style={{ color: 'var(--lp-text-muted)' }}>{t('landing.footer.contact')}</div>
            <a
              href={`tel:${SITE_CONFIG.phone.replace(/\s/g, "")}`}
              dir="ltr"
              className="text-sm hover:text-gold transition-colors duration-200 w-fit cursor-pointer text-start"
              style={{ color: 'var(--lp-text-body)' }}
            >
              {SITE_CONFIG.phone}
            </a>
            <a
              href={`mailto:${SITE_CONFIG.email}`}
              dir="ltr"
              className="text-sm hover:text-gold transition-colors duration-200 w-fit cursor-pointer text-start"
              style={{ color: 'var(--lp-text-body)' }}
            >
              {SITE_CONFIG.email}
            </a>
            <span className="text-sm" style={{ color: 'var(--lp-text-body)' }}>
              {SITE_CONFIG.address}
            </span>
          </div>

          {/* Social */}
          <div className="flex flex-col gap-3">
            <div className="text-xs font-bold tracking-widest uppercase mb-1" style={{ color: 'var(--lp-text-muted)' }}>{t('landing.footer.follow')}</div>
            <div className="flex items-center gap-3">
              {socialLinks.map((social) => (
                <a
                  key={social.label}
                  href={social.href}
                  aria-label={social.label}
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-[#9CCBE6]/40 hover:text-gold transition-all duration-200 cursor-pointer"
                  style={{
                    background: "rgba(156,203,230,0.05)",
                    border: "1px solid rgba(156,203,230,0.08)",
                  }}
                  onMouseEnter={e => {
                    (e.currentTarget as HTMLAnchorElement).style.borderColor = "rgba(201,146,42,0.3)";
                    (e.currentTarget as HTMLAnchorElement).style.background = "rgba(201,146,42,0.06)";
                  }}
                  onMouseLeave={e => {
                    (e.currentTarget as HTMLAnchorElement).style.borderColor = "rgba(156,203,230,0.08)";
                    (e.currentTarget as HTMLAnchorElement).style.background = "rgba(156,203,230,0.05)";
                  }}
                >
                  {social.icon}
                </a>
              ))}
            </div>
          </div>
        </div>

        <PoweredByKhatwa tone={isDark ? "onDark" : "onLight"} />

        {/* Divider */}
        <div
          className="h-px mb-7"
          style={{ background: 'linear-gradient(90deg, transparent, rgba(25,78,107,0.3), transparent)' }}
        />

        {/* Bottom row */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-xs" style={{ color: 'var(--lp-text-muted)' }}>
            © 2025 Captain English. {t('landing.footer.rights')}
          </div>
          <div className="flex items-center gap-2">
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ background: "rgba(201,146,42,0.5)" }}
            />
            <span className="text-xs" style={{ color: 'var(--lp-text-muted)' }}>{t('landing.footer.madeWith')}</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
