import { useState, useEffect } from "react";
import GooeyNav from "../reactbits/GooeyNav/GooeyNav";

const navItems = [
  { label: "الرئيسية", href: "#hero" },
  { label: "المهارات", href: "#skills" },
  { label: "لماذا نحن", href: "#why-us" },
  { label: "الصفوف", href: "#grades" },
  { label: "سجل الآن", href: "#cta" },
];

export default function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false);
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
        className="fixed top-0 left-0 right-0 z-50 px-4 pt-3 transition-all duration-500"
      >
        <div
          className="flex items-center justify-between px-4 sm:px-5 py-3 rounded-2xl transition-all duration-500"
          style={{
            background: scrolled
              ? "rgba(1,13,28,0.92)"
              : "rgba(1,13,28,0.55)",
            backdropFilter: "blur(20px)",
            WebkitBackdropFilter: "blur(20px)",
            border: scrolled
              ? "1px solid rgba(156,203,230,0.12)"
              : "1px solid rgba(156,203,230,0.06)",
            boxShadow: scrolled
              ? "0 8px 40px rgba(0,0,0,0.4), inset 0 1px 0 rgba(156,203,230,0.04)"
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
              items={navItems}
              initialActiveIndex={0}
              animationTime={600}
              particleCount={12}
              colors={[1, 2, 3, 1, 2, 3, 1, 4]}
            />
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <a
              href="/login"
              className="text-[#9CCBE6]/60 hover:text-[#9CCBE6] transition-colors duration-200 text-sm font-medium hidden md:block"
            >
              تسجيل الدخول
            </a>
            <a
              href="/register"
              className="btn-gold px-4 py-2 text-xs sm:text-sm font-bold inline-block whitespace-nowrap"
            >
              انضم الآن
            </a>

            {/* Hamburger */}
            <button
              type="button"
              aria-label="Open menu"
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
          background: "rgba(1,13,28,0.96)",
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
              className="text-[#F2F2F2] text-2xl font-display font-bold hover:text-gold transition-colors duration-200 animate-fade-up"
              style={{ animationDelay: `${0.05 * i}s` }}
            >
              {item.label}
            </a>
          ))}
          <div className="h-px w-16 mt-2" style={{ background: "linear-gradient(90deg, transparent, rgba(152,184,212,0.35), transparent)" }} />
          <a
            href="/login"
            onClick={() => setMenuOpen(false)}
            className="text-[#9CCBE6]/60 hover:text-[#9CCBE6] transition-colors text-base font-medium"
          >
            تسجيل الدخول
          </a>
        </nav>
      </div>
    </>
  );
}
