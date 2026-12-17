import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Menu, Moon, Sun, X } from "lucide-react";
import { ActionLink, Wordmark, useLanding } from "./primitives";

export function Navbar({ isDark, onToggleTheme }: { isDark: boolean; onToggleTheme?: () => void }) {
  const { content, ui } = useLanding();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const links = content.sections.filter((s) => s.nav).map((s) => ({ label: s.nav as string, href: `#${s.id}` }));

  // The bar turns into a glass pill once the page is scrolled. Done here (not only by initLandingFx) so it also
  // happens when motion is off or the effects could not start: the bar never floats unbacked over the content.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const update = () => { header.dataset.scrolled = String(window.scrollY > 40); };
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

  const showcase = content.hero.layout === "showcase";
  const round = "sl-nav-btn grid size-11 place-items-center rounded-full border-[1.5px] border-[var(--sl-brand-text)] text-[var(--sl-brand-text)] backdrop-blur-sm transition-colors hover:bg-[var(--sl-brand)] hover:text-white sm:size-12";

  const themeToggle =
    content.theme === "follow" && onToggleTheme ? (
      <button type="button" data-theme-toggle onClick={onToggleTheme} aria-label={isDark ? ui.lightMode : ui.darkMode} className={round}>
        {isDark ? <Sun className="size-5" aria-hidden="true" /> : <Moon className="size-5" aria-hidden="true" />}
      </button>
    ) : null;
  const menuButton = (
    <button
      ref={buttonRef}
      data-magnetic
      type="button"
      onClick={() => setOpen((v) => !v)}
      aria-expanded={open}
      aria-controls="sl-menu"
      aria-label={open ? ui.menuClose : ui.menuOpen}
      className="sl-menu-btn grid size-11 place-items-center rounded-full bg-[var(--sl-brand)] text-white transition-[scale] hover:scale-105 sm:size-12"
    >
      {open ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-6" strokeWidth={2.25} aria-hidden="true" />}
    </button>
  );

  return (
    <header ref={headerRef} data-nav className="fixed inset-x-0 top-0 z-50">
      <div data-hero-nav className="sl-nav-bar relative mx-auto flex max-w-[1520px] items-center justify-between gap-2 px-5 py-5 sm:px-8 lg:px-[5%] lg:py-8">
        <Wordmark name={content.brand?.navName} className="min-w-0 max-sm:gap-2 [&>span]:leading-tight max-sm:[&>span]:whitespace-normal max-sm:[&>span]:text-sm" />
        <div className={`flex shrink-0 items-center sm:gap-3 md:relative ${showcase ? "gap-2" : "gap-2.5"}`}>
          {showcase ? (
            <>
              {menuButton}
              {themeToggle}
              <Link to="/login" className="sl-nav-btn hidden items-center whitespace-nowrap sm:inline-flex rounded-full border-[1.5px] border-[var(--sl-brand-text)] px-3.5 py-2 text-[0.85rem] font-bold text-[var(--sl-brand-text)] backdrop-blur-sm transition-colors hover:bg-[var(--sl-brand)] hover:text-white sm:px-5 sm:py-2.5 sm:text-[0.95rem]">
                {ui.login}
              </Link>
              <ActionLink
                to={content.cta.href}
                data-magnetic
                className="sl-nav-join inline-flex items-center whitespace-nowrap rounded-full bg-[var(--sl-brand)] px-3.5 py-2 text-[0.85rem] font-bold text-white transition-opacity hover:opacity-90 sm:px-5 sm:py-2.5 sm:text-[0.95rem]"
              >
                {content.cta.navLabel ?? content.cta.label}
              </ActionLink>
            </>
          ) : (
            <>
              <ActionLink
                to={content.cta.href}
                data-magnetic
                className="sl-nav-btn hidden items-center rounded-full border-[1.5px] border-[var(--sl-brand-text)] px-5 py-2.5 text-[0.95rem] font-semibold text-[var(--sl-brand-text)] backdrop-blur-sm transition-colors hover:bg-[var(--sl-brand)] hover:text-white sm:inline-flex"
              >
                {content.cta.label}
              </ActionLink>
              {themeToggle}
              {menuButton}
            </>
          )}

          {/* The showcase trigger is the first 3rem-wide action on desktop. */}
          <AnimatePresence>
            {open && (
              <motion.nav
                id="sl-menu"
                aria-label={ui.menuLabel}
                initial={{ opacity: 0, y: -12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.98 }}
                transition={{ duration: 0.22, ease: "easeOut" }}
                className={`sl-menu absolute top-full origin-top overflow-hidden rounded-3xl bg-[var(--sl-deep)] p-3 text-white ring-1 ring-white/10 max-md:inset-x-5 md:mt-2 md:w-80 ${showcase ? "md:end-[calc(100%-3rem)]" : "md:end-0"}`}
              >
                {links.length > 0 && (
                  <ul>
                    {links.map((l) => (
                      <li key={l.href}>
                        <a href={l.href} onClick={() => setOpen(false)} className="block rounded-2xl px-4 py-3 text-[1.05rem] font-medium transition-colors hover:bg-white/10">
                          {l.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                <div className={`grid grid-cols-2 gap-2 pt-3 ${links.length > 0 ? "mt-2 border-t border-white/10" : ""}`}>
                  <Link to="/login" className="rounded-2xl px-4 py-3 text-center font-semibold ring-1 ring-white/20 transition-colors hover:bg-white/10">
                    {ui.login}
                  </Link>
                  <ActionLink to={content.cta.href} className="sl-menu-cta rounded-2xl bg-[var(--sl-accent)] px-4 py-3 text-center font-bold text-[var(--sl-on-accent)] transition-opacity hover:opacity-90">
                    {content.cta.label}
                  </ActionLink>
                </div>
              </motion.nav>
            )}
          </AnimatePresence>
        </div>
      </div>
    </header>
  );
}
