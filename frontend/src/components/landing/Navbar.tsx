import { useState, useEffect } from "react";
import GooeyNav from "../reactbits/GooeyNav/GooeyNav";
import { useTranslation } from "react-i18next";

interface NavbarProps {
  isDark?: boolean;
  onToggleTheme?: () => void;
}

const NAV_ITEMS = [
  { key: "landing.nav.home", href: "#hero" },
  { key: "landing.nav.skills", href: "#skills" },
  { key: "landing.nav.why", href: "#why-us" },
  { key: "landing.nav.grades", href: "#grades" },
  { key: "landing.nav.register", href: "#cta" },
];

export default function Navbar({ isDark = true, onToggleTheme }: NavbarProps) {
  const { t, i18n } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const navItems = NAV_ITEMS.map((n) => ({ label: t(n.key), href: n.href }));
  const nextLang = i18n.language === "ar" ? "en" : "ar";
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.body.style.overflow = menuOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [menuOpen]);

  return (
    <>
      <header
        className="fixed top-0 end-0 start-0 z-50 px-4 pt-3 transition-all duration-500"
      >
        <div
          className="flex items-center justify-between px-4 sm:px-5 py-3 rounded-2xl transition-all duration-500"
          style={{
            background: scrolled
              ? isDark ? "rgba(1,13,28,0.92)" : "rgba(240,246,255,0.95)"
              : isDark ? "rgba(1,13,28,0.55)" : "rgba(240,246,255,0.75)",
            backdropFilter: "blur(20px)",
            WebkitBackdropFilter: "blur(20px)",
            border: scrolled
              ? isDark ? "1px solid rgba(156,203,230,0.12)" : "1px solid rgba(55,126,163,0.18)"
              : isDark ? "1px solid rgba(156,203,230,0.06)" : "1px solid rgba(55,126,163,0.10)",
            boxShadow: scrolled
              ? isDark
                ? "0 8px 40px rgba(0,0,0,0.4), inset 0 1px 0 rgba(156,203,230,0.04)"
                : "0 4px 24px rgba(55,126,163,0.12)"
              : "none",
          }}
        >
          {/* Brand */}
          <a href="#hero" className="flex items-center gap-3 shrink-0">
            <img
              src="/logos/logo-original.png"
              alt="Captain English"
              className="h-9 w-auto object-contain"
            />
          </a>

          {/* Desktop nav */}
          <div className="hidden lg:flex flex-1 justify-center min-w-0 overflow-hidden">
            <GooeyNav
              key={i18n.language}
              items={navItems}
              initialActiveIndex={0}
              animationTime={600}
              particleCount={12}
              colors={[1, 2, 3, 1, 2, 3, 1, 4]}
              textColor={isDark ? 'white' : '#194e6b'}
            />
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <a
              href="/login"
              className="transition-colors duration-200 text-sm font-medium hidden md:block"
              style={{ color: isDark ? "rgba(156,203,230,0.60)" : "rgba(25,78,107,0.70)" }}
            >
              {t('auth.login.submit')}
            </a>
            <a
              href="/register"
              className="btn-gold px-4 py-2 text-xs sm:text-sm font-bold inline-block whitespace-nowrap"
            >
              {t('landing.joinNow')}
            </a>

            {/* Language toggle */}
            <button
              type="button"
              aria-label={t('common.switchLanguage')}
              title={t('common.switchLanguage')}
              onClick={() => i18n.changeLanguage(nextLang)}
              className="h-9 px-2.5 flex items-center justify-center rounded-lg text-xs font-bold transition-colors duration-200 cursor-pointer"
              style={{
                border: `1px solid ${isDark ? "rgba(156,203,230,0.18)" : "rgba(55,126,163,0.25)"}`,
                background: isDark ? "rgba(156,203,230,0.06)" : "rgba(55,126,163,0.08)",
                color: isDark ? "#9CCBE6" : "#194e6b",
              }}
            >
              <span lang={nextLang}>{nextLang === "en" ? "EN" : "ع"}</span>
            </button>

            {/* Theme toggle */}
            <button
              type="button"
              aria-label={isDark ? t('common.lightMode') : t('common.darkMode')}
              onClick={onToggleTheme}
              className="w-9 h-9 flex items-center justify-center rounded-lg transition-colors duration-200 cursor-pointer"
              style={{
                border: `1px solid ${isDark ? "rgba(156,203,230,0.18)" : "rgba(55,126,163,0.25)"}`,
                background: isDark ? "rgba(156,203,230,0.06)" : "rgba(55,126,163,0.08)",
                color: isDark ? "#9CCBE6" : "#194e6b",
              }}
            >
              {isDark ? (
                /* Sun icon */
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="4"/>
                  <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>
                </svg>
              ) : (
                /* Moon icon */
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
                </svg>
              )}
            </button>

            {/* Hamburger */}
            <button
              type="button"
              aria-label={t('landing.openMenu')}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="lg:hidden w-9 h-9 flex flex-col items-center justify-center gap-[5px] cursor-pointer rounded-lg border border-[#194E6B]/50 hover:border-gold/40 transition-colors duration-200"
            >
              <span
                className={`block h-0.5 w-4 bg-[#F2F2F2] transition-all duration-300 ${
                  menuOpen ? "translate-y-[7px] rotate-45" : ""
                }`}
              />
              <span
                className={`block h-0.5 w-4 bg-[#F2F2F2] transition-all duration-300 ${
                  menuOpen ? "opacity-0 scale-x-0" : ""
                }`}
              />
              <span
                className={`block h-0.5 w-4 bg-[#F2F2F2] transition-all duration-300 ${
                  menuOpen ? "-translate-y-[7px] -rotate-45" : ""
                }`}
              />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile menu overlay */}
      <div
        className={`fixed inset-0 z-40 lg:hidden transition-all duration-400 ${
          menuOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
        style={{
          background: isDark ? "rgba(1,13,28,0.96)" : "rgba(240,246,255,0.97)",
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
        }}
        onClick={() => setMenuOpen(false)}
      >
        {/* Ambient glow */}
        <div
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-80 rounded-full pointer-events-none"
          style={{ background: "radial-gradient(circle, rgba(80,140,210,0.06) 0%, transparent 70%)" }}
        />

        <nav
          className="flex flex-col items-center justify-center h-full gap-7 px-6"
          onClick={(e) => e.stopPropagation()}
        >
          {navItems.map((item, i) => (
            <a
              key={item.href}
              href={item.href}
              onClick={() => setMenuOpen(false)}
              className="text-2xl font-display font-bold hover:text-gold transition-colors duration-200 animate-fade-up"
              style={{ color: isDark ? '#F2F2F2' : '#0a1e35', animationDelay: `${0.05 * i}s` }}
            >
              {item.label}
            </a>
          ))}
          <div className="h-px w-16 mt-2" style={{ background: "linear-gradient(90deg, transparent, rgba(152,184,212,0.35), transparent)" }} />
          <a
            href="/login"
            onClick={() => setMenuOpen(false)}
            className="transition-colors text-base font-medium"
            style={{ color: isDark ? 'rgba(156,203,230,0.60)' : 'rgba(25,78,107,0.70)' }}
          >
            {t('auth.login.submit')}
          </a>
        </nav>
      </div>
    </>
  );
}
