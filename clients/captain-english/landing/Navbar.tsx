import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Menu, Moon, Sun, UserRound, X } from "lucide-react";
import { BOOK_HREF, NAV_LINKS } from "./content";
import { Wordmark } from "./primitives";

export function Navbar({ isDark, onToggleTheme }: { isDark: boolean; onToggleTheme: () => void }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const round = "grid size-11 place-items-center rounded-full border-[1.5px] border-[var(--aw-navy-text)] bg-[var(--aw-nav-btn-bg)] text-[var(--aw-navy-text)] backdrop-blur-sm transition-colors hover:bg-[var(--aw-navy)] hover:text-white sm:size-12";

  return (
    <header data-nav className="fixed inset-x-0 top-0 z-50">
      <div data-hero-nav className="aw-nav-bar mx-auto flex max-w-[1520px] items-center justify-between px-5 py-5 sm:px-8 lg:px-[5%] lg:py-8">
        <Wordmark />

        <div className="flex items-center gap-2.5 sm:gap-3">
          <Link
            to="/login"
            data-magnetic
            className="hidden items-center gap-2.5 rounded-full border-[1.5px] border-[var(--aw-navy-text)] bg-[var(--aw-nav-btn-bg)] px-5 py-2.5 text-[0.95rem] font-semibold text-[var(--aw-navy-text)] backdrop-blur-sm transition-colors hover:bg-[var(--aw-navy)] hover:text-white sm:inline-flex"
          >
            <UserRound className="size-4" aria-hidden="true" />
            تسجيل الدخول
          </Link>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? "الوضع الفاتح" : "الوضع الداكن"}
            className={round}
          >
            {isDark ? <Sun className="size-5" aria-hidden="true" /> : <Moon className="size-5" aria-hidden="true" />}
          </button>
          <button
            ref={buttonRef}
            data-magnetic
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="aw-menu"
            aria-label={open ? "إغلاق القائمة" : "فتح القائمة"}
            className="grid size-11 place-items-center rounded-full bg-[var(--aw-navy)] text-white shadow-[0_10px_24px_-10px_rgba(2,23,50,0.7)] transition-[scale] hover:scale-105 sm:size-12"
          >
            {open ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-6" strokeWidth={2.25} aria-hidden="true" />}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {open && (
          <motion.nav
            id="aw-menu"
            aria-label="القائمة الرئيسية"
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="absolute left-5 top-[5.25rem] w-[min(20rem,calc(100vw-2.5rem))] origin-top-left overflow-hidden rounded-3xl bg-[var(--aw-navy-deep)] p-3 text-white shadow-[0_30px_60px_-20px_rgba(2,23,50,0.6)] ring-1 ring-white/10 sm:left-8 lg:left-[5%] lg:top-[6.75rem]"
          >
            <ul>
              {NAV_LINKS.map((l) => (
                <li key={l.href}>
                  <a
                    href={l.href}
                    onClick={() => setOpen(false)}
                    className="block rounded-2xl px-4 py-3 text-[1.05rem] font-medium transition-colors hover:bg-white/10"
                  >
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
            <div className="mt-2 grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
              <Link to="/login" className="rounded-2xl px-4 py-3 text-center font-semibold ring-1 ring-white/20 transition-colors hover:bg-white/10">
                تسجيل الدخول
              </Link>
              <Link to={BOOK_HREF} className="rounded-2xl bg-[var(--aw-gold)] px-4 py-3 text-center font-bold text-[#021732] transition-colors hover:bg-[var(--aw-gold-hot)]">
                سجل الآن
              </Link>
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
