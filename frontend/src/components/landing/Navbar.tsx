import { useState, useEffect } from "react";
import GooeyNav from "../reactbits/GooeyNav/GooeyNav";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";

const navItems = [
  { label: "الرئيسية", href: "#hero" },
  { label: "المهارات", href: "#skills" },
  { label: "لماذا نحن", href: "#why-us" },
  { label: "الصفوف", href: "#grades" },
  { label: "سجل الآن", href: "#cta" },
];

export default function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    document.body.style.overflow = menuOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  return (
    <>
      <header className="fixed top-0 left-0 right-0 z-50 flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 bg-[#021732]/90 backdrop-blur-md border-b border-[#194E6B]/40">
        <div className="flex items-center gap-3 shrink-0">
          <img
            src="/logos/iconmark.png"
            alt="Captain English"
            className="h-9 w-9 object-contain"
          />
          <span className="font-display font-bold text-base hidden sm:block text-[#F2F2F2]">
            Captain <span className="text-gold">English</span>
          </span>
        </div>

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

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <ThemeToggle />
          <a
            href="/login"
            className="text-[#9CCBE6]/70 hover:text-[#9CCBE6] transition-colors text-sm font-medium hidden md:block"
          >
            تسجيل الدخول
          </a>
          <a
            href="/register"
            className="btn-gold px-3 sm:px-4 py-2 text-xs sm:text-sm font-bold inline-block whitespace-nowrap"
          >
            انضم الآن
          </a>

          {/* Hamburger */}
          <Button
            type="button"
            variant="ghost"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className="lg:hidden w-10 h-10 p-0 flex flex-col items-center justify-center gap-1.5 rounded-lg border border-atlantic/60 hover:border-gold/50 transition-colors"
          >
            <span
              className={`block h-0.5 w-5 bg-[#F2F2F2] transition-transform duration-300 ${
                menuOpen ? "translate-y-2 rotate-45" : ""
              }`}
            />
            <span
              className={`block h-0.5 w-5 bg-[#F2F2F2] transition-opacity duration-300 ${
                menuOpen ? "opacity-0" : "opacity-100"
              }`}
            />
            <span
              className={`block h-0.5 w-5 bg-[#F2F2F2] transition-transform duration-300 ${
                menuOpen ? "-translate-y-2 -rotate-45" : ""
              }`}
            />
          </Button>
        </div>
      </header>

      {/* Mobile menu overlay */}
      <div
        className={`fixed inset-0 z-40 lg:hidden transition-opacity duration-300 ${
          menuOpen
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        }`}
        style={{
          background: "rgba(2,23,50,0.92)",
          backdropFilter: "blur(10px)",
        }}
        onClick={() => setMenuOpen(false)}
      >
        <nav
          className="flex flex-col items-center justify-center h-full gap-6 px-6"
          onClick={(e) => e.stopPropagation()}
        >
          {navItems.map((item) => (
            <a
              key={item.href}
              href={item.href}
              onClick={() => setMenuOpen(false)}
              className="text-[#F2F2F2] text-2xl font-display font-bold hover:text-gold transition-colors"
            >
              {item.label}
            </a>
          ))}
          <a
            href="/login"
            onClick={() => setMenuOpen(false)}
            className="text-[#9CCBE6]/70 hover:text-[#9CCBE6] transition-colors text-base font-medium mt-4"
          >
            تسجيل الدخول
          </a>
        </nav>
      </div>
    </>
  );
}
