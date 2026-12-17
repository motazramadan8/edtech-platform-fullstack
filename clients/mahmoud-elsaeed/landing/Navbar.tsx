import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Menu, Phone, X } from "lucide-react";
import { BOOK_HREF, NAV_LINKS } from "./content";
import { Wordmark } from "./primitives";

export function Navbar() {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  // The glass pill behind the bar once the page has scrolled. A plain listener, not the GSAP layer:
  // with reduced motion (or if the effects fail) the ink wordmark must still sit on the cream pill,
  // never on the dark-red sections underneath.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const update = () => {
      header.dataset.scrolled = String(window.scrollY > 40);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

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

  return (
    <header ref={headerRef} data-nav className="fixed inset-x-0 top-0 z-50">
      <div data-hero-nav className="me-nav-bar mx-auto flex max-w-[1520px] items-center justify-between px-5 py-5 sm:px-8 lg:px-[5%] lg:py-8">
        <Wordmark />

        <div className="flex items-center gap-3">
          <Link
            to={BOOK_HREF}
            data-magnetic
            className="hidden items-center gap-2.5 rounded-full border-[1.5px] border-[var(--me-burgundy)] bg-white/40 px-5 py-2.5 text-[0.95rem] font-semibold text-[var(--me-burgundy)] backdrop-blur-sm transition-colors hover:bg-[var(--me-burgundy)] hover:text-white sm:inline-flex"
          >
            <Phone className="size-4" fill="currentColor" strokeWidth={0} aria-hidden="true" />
            Book a Free Session
          </Link>
          <button
            ref={buttonRef}
            data-magnetic
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="me-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            className="grid size-12 place-items-center rounded-full bg-[var(--me-burgundy)] text-white shadow-[0_10px_24px_-10px_rgba(79,7,17,0.7)] transition-[scale] hover:scale-105 sm:size-14"
          >
            {open ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-6" strokeWidth={2.25} aria-hidden="true" />}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {open && (
          <motion.nav
            id="me-menu"
            aria-label="Main"
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="absolute right-5 top-[5.25rem] w-[min(20rem,calc(100vw-2.5rem))] origin-top-right overflow-hidden rounded-3xl bg-[var(--me-burgundy-deep)] p-3 text-white shadow-[0_30px_60px_-20px_rgba(40,0,8,0.6)] sm:right-8 lg:right-[5%] lg:top-[6.75rem]"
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
                Log in
              </Link>
              <Link to={BOOK_HREF} className="rounded-2xl bg-[var(--me-gold)] px-4 py-3 text-center font-semibold text-[var(--me-ink)] transition-colors hover:bg-[#ffc23d]">
                Sign up
              </Link>
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
