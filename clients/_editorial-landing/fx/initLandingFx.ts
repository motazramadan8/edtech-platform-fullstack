/**
 * Landing-page motion engine (GSAP + Lenis).
 *
 * Markup opts in with data-attributes, so the components stay declarative:
 *   data-reveal            fade/rise when scrolled into view (batched)
 *   data-split             words rise out of line masks
 *   data-scrub-words       words fill from faint → solid while scrolling
 *   data-scramble-in       text decodes when scrolled into view
 *   data-draw / -once      SVG strokes draw on (scrubbed / once)
 *   data-card-group > data-card-3d   3D flip-in stagger
 *   data-tilt              pointer tilt + spotlight (fine pointers)
 *   data-magnetic          button follows the pointer
 *   data-clip              clip-path wipe + inner image zoom
 *   data-count="4.9"       number counts up
 *   data-expand            section grows from inset card to full-bleed
 *   data-marquee           velocity-reactive infinite marquee
 *   data-depth="n"         hero mouse parallax layer
 *
 * Direction-aware (`sign` = +1 left to right, -1 right to left) and script-aware: letters are only split or scrambled in
 * Latin text, because Arabic letters join. A part the page leaves out is skipped.
 *
 * Everything lives inside gsap.matchMedia: with prefers-reduced-motion the page stays static.
 */
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { ScrambleTextPlugin } from "gsap/ScrambleTextPlugin";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import Lenis from "lenis";
import "lenis/dist/lenis.css";
import { isLatin } from "../../_standard-landing/ui";

gsap.registerPlugin(ScrollTrigger, SplitText, ScrambleTextPlugin, DrawSVGPlugin);

/**
 * SplitText's default aria ("auto") puts aria-label on the split element, which ARIA allows on headings (h1-h6 or
 * role="heading") but not on
 * a plain <p>/<span>/<div>. "hidden" would hide the text from screen readers entirely (GSAP 3.15 makes no copy).
 * So: headings keep "auto"; anything else gets "none", where the split pieces stay ordinary readable inline text.
 */
function splitAria(el: Element): "auto" | "none" {
  return /^H[1-6]$/.test(el.tagName) || el.getAttribute("role") === "heading" ? "auto" : "none";
}

const PIXEL_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&";
const DRAWABLE = "path, line, circle, rect";

type Disposer = () => void;

function fontsReady(ms = 2000): Promise<unknown> {
  return Promise.race([document.fonts?.ready ?? Promise.resolve(), new Promise((r) => setTimeout(r, ms))]);
}

export function initLandingFx(root: HTMLElement): Disposer {
  const mm = gsap.matchMedia(root);
  const sign = getComputedStyle(root).direction === "rtl" ? -1 : 1;

  mm.add(
    { motion: "(prefers-reduced-motion: no-preference)", fine: "(pointer: fine)" },
    (ctx) => {
      const { motion, fine } = ctx.conditions as { motion: boolean; fine: boolean };
      const loader = root.querySelector<HTMLElement>("[data-loader]");
      if (!motion) {
        if (loader) loader.style.display = "none";
        return;
      }

      const disposers: Disposer[] = [];
      let cancelled = false;

      // ── Smooth scroll, driven by GSAP's ticker so ScrollTrigger stays in sync ──
      const lenis = new Lenis({ lerp: 0.09, anchors: { offset: -90 } });
      lenis.on("scroll", ScrollTrigger.update);
      const tick = (time: number) => lenis.raf(time * 1000);
      gsap.ticker.add(tick);
      gsap.ticker.lagSmoothing(0);

      if (loader) {
        lenis.stop();
        const prev = history.scrollRestoration;
        history.scrollRestoration = "manual";
        window.scrollTo(0, 0);
        disposers.push(() => (history.scrollRestoration = prev));
        const paths = loader.querySelectorAll("[data-loader-path]");
        if (paths.length) gsap.set(paths, { drawSVG: "0%" });
      }

      fontsReady().then(() => {
        if (cancelled) return;
        ctx.add(() => {
          buildIntro(root, loader, lenis);
          buildScroll(root, disposers, sign);
          if (fine) buildPointer(root, disposers);
        });
        ScrollTrigger.refresh();
      });

      return () => {
        cancelled = true;
        disposers.forEach((d) => d());
        gsap.ticker.remove(tick);
        lenis.destroy();
      };
    },
  );

  return () => mm.revert();
}

/* ───────────────────────────── Intro (loader → hero) ───────────────────────────── */
function buildIntro(root: HTMLElement, loader: HTMLElement | null, lenis: Lenis) {
  const qa = (s: string) => Array.from(root.querySelectorAll<HTMLElement>(s));
  const tl = gsap.timeline({ defaults: { ease: "expo.out" } });

  if (loader) {
    const paths = loader.querySelectorAll("[data-loader-path]");
    const count = loader.querySelector("[data-loader-count]");
    const counter = { v: 0 };
    if (paths.length) tl.to(paths, { drawSVG: "100%", duration: 0.95, ease: "power2.inOut", stagger: 0.08 }, 0);
    tl.to(counter, {
      v: 100,
      duration: 1,
      ease: "power2.inOut",
      onUpdate: () => {
        if (count) count.textContent = String(Math.round(counter.v)).padStart(3, "0");
      },
    }, 0);
    if (paths.length) tl.to(paths, { fillOpacity: 1, duration: 0.3, ease: "none" }, 0.8);
    tl.to(loader, { yPercent: -100, duration: 1.05, ease: "expo.inOut" }, 1.1)
      .set(loader, { display: "none" })
      .call(() => lenis.start(), [], 1.6);
  }

  const t = loader ? 1.45 : 0.1;

  tl.fromTo(
    "[data-hero-portrait]",
    { clipPath: "inset(100% 0% 0% 0%)", scale: 1.25 },
    { clipPath: "inset(0% 0% 0% 0%)", scale: 1, duration: 1.7 },
    t - 0.3,
  )
    .from("[data-hero-wash]", { yPercent: 100, duration: 1.5 }, t - 0.1)
    .from("[data-pixel-field]", { autoAlpha: 0, duration: 1.2, ease: "none" }, t + 0.6)
    .from("[data-hero-nav]", { yPercent: -120, autoAlpha: 0, duration: 1.1 }, t + 0.2);

  const title = root.querySelector<HTMLElement>("[data-hero-title]");
  if (title) {
    const split = SplitText.create(title, { type: "lines", mask: "lines", aria: splitAria(title) });
    tl.from(split.lines, { yPercent: 115, duration: 1.3, stagger: 0.12 }, t + 0.1);
  }
  tl.from("[data-hero-copy]", { y: 24, autoAlpha: 0, duration: 1.1 }, t + 0.45);

  qa("[data-scramble]").forEach((el, i) => {
    const text = el.textContent ?? "";
    if (!isLatin(text)) return;
    tl.from(el, { autoAlpha: 0, duration: 0.2 }, t + 0.75 + i * 0.15).to(
      el,
      { duration: 1, scrambleText: { text, chars: "upperCase", speed: 0.5 } },
      "<",
    );
  });

  qa("[data-hero-pillar]").forEach((el, i) => {
    const num = el.querySelector<HTMLElement>("[data-num]");
    const at = t + 0.35 + i * 0.12;
    tl.from(el, { x: -60, autoAlpha: 0, duration: 1.2 }, at);
    if (num) tl.to(num, { duration: 0.9, scrambleText: { text: num.textContent ?? "", chars: "0123456789", speed: 0.6 } }, at);
  });

  qa("[data-pixel-line]").forEach((el, i) => {
    const text = el.textContent ?? "";
    const rise = tl.fromTo(el, { autoAlpha: 0, y: 50 }, { autoAlpha: 1, y: 0, duration: 1.1 }, t + 0.3 + i * 0.18);
    if (isLatin(text)) rise.to(el, { duration: 1.7, ease: "none", scrambleText: { text, chars: PIXEL_CHARS, revealDelay: 0.35, speed: 0.45 } }, "<");
  });

  tl.from("[data-hero-cta]", { scale: 0.3, autoAlpha: 0, duration: 1.3, ease: "elastic.out(1, 0.55)" }, t + 0.95);
  return tl;
}

/* ───────────────────────────── Scroll-driven ───────────────────────────── */
function buildScroll(root: HTMLElement, disposers: Disposer[], sign: number) {
  const qa = (s: string, scope: ParentNode = root) => Array.from(scope.querySelectorAll<HTMLElement>(s));

  // Reading-progress bar
  gsap.fromTo("[data-progress]", { scaleX: 0 }, {
    scaleX: 1,
    ease: "none",
    scrollTrigger: { trigger: root, start: "top top", end: "bottom bottom", scrub: 0.3 },
  });

  // Navbar: hides on the way down, returns on the way up (the glass pill itself is set by Navbar.tsx)
  const header = root.querySelector<HTMLElement>("[data-nav]");
  if (header) {
    const shift = gsap.quickTo(header, "yPercent", { duration: 0.5, ease: "power3.out" });
    ScrollTrigger.create({
      start: 0,
      end: "max",
      onUpdate: (self) => {
        const y = self.scroll();
        const menuOpen = !!header.querySelector("[aria-expanded='true']");
        shift(!menuOpen && self.direction === 1 && y > 260 ? -140 : 0);
      },
    });
  }

  // Hero parallax on scroll
  const hero = root.querySelector<HTMLElement>("[data-hero]");
  if (hero) {
    const tl = gsap.timeline({ scrollTrigger: { trigger: hero, start: "top top", end: "bottom top", scrub: true } })
      .to("[data-hero-portrait-wrap]", { yPercent: 16, ease: "none" }, 0)
      .to("[data-hero-intro]", { y: -160, autoAlpha: 0, ease: "none" }, 0);
    if (hero.querySelector("[data-hero-pillars]")) tl.to("[data-hero-pillars]", { y: -110, autoAlpha: 0, ease: "none" }, 0);
    tl.to("[data-hero-pixel]", { y: -70, ease: "none" }, 0);
  }

  // Generic reveal (batched so siblings stagger together)
  const reveals = qa("[data-reveal]");
  gsap.set(reveals, { y: 60, autoAlpha: 0 });
  ScrollTrigger.batch(reveals, {
    start: "top 88%",
    once: true,
    onEnter: (els) => gsap.to(els, { y: 0, autoAlpha: 1, duration: 1.2, ease: "expo.out", stagger: 0.12 }),
  });

  qa("[data-line-grow]").forEach((el) =>
    gsap.from(el, { scaleX: 0, transformOrigin: sign < 0 ? "100% 50%" : "0% 50%", duration: 1.3, ease: "expo.out", scrollTrigger: { trigger: el, start: "top 90%" } }),
  );

  // Headlines: words rise out of line masks
  qa("[data-split]").forEach((el) => {
    const split = SplitText.create(el, { type: "lines,words", mask: "lines", aria: splitAria(el) });
    gsap.from(split.words, {
      yPercent: 120,
      rotate: 4 * sign,
      duration: 1.2,
      ease: "expo.out",
      stagger: 0.04,
      scrollTrigger: { trigger: el, start: "top 85%" },
    });
  });

  // Words fill in as you read
  qa("[data-scrub-words]").forEach((el) => {
    const split = SplitText.create(el, { type: "words", aria: splitAria(el) });
    gsap.fromTo(split.words, { opacity: 0.12 }, {
      opacity: 1,
      stagger: 0.08,
      ease: "none",
      scrollTrigger: { trigger: el, start: "top 85%", end: "top 35%", scrub: true },
    });
  });

  qa("[data-scramble-in]").forEach((el) => {
    const text = el.textContent ?? "";
    if (!isLatin(text)) return;
    gsap.to(el, { duration: 1.6, scrambleText: { text, chars: "lowerCase", speed: 0.4, revealDelay: 0.3 }, scrollTrigger: { trigger: el, start: "top 88%" } });
  });

  // SVG line art
  qa("[data-draw]").forEach((svg) =>
    gsap.fromTo(svg.querySelectorAll(DRAWABLE), { drawSVG: "0%" }, {
      drawSVG: "100%",
      ease: "none",
      stagger: 0.008,
      scrollTrigger: { trigger: svg.parentElement ?? svg, start: "top 80%", end: "bottom 30%", scrub: 1 },
    }),
  );
  qa("[data-draw-once]").forEach((svg) =>
    gsap.from(svg.querySelectorAll(DRAWABLE), { drawSVG: "0%", duration: 1.4, ease: "power2.inOut", stagger: 0.25, scrollTrigger: { trigger: svg, start: "top 88%" } }),
  );

  // 3D card flip-in, per group
  qa("[data-card-group]").forEach((group) => {
    const cards = qa("[data-card-3d]", group);
    gsap.from(cards, {
      y: 140,
      rotationX: -45,
      autoAlpha: 0,
      transformPerspective: 1200,
      transformOrigin: "50% 100%",
      duration: 1.4,
      ease: "expo.out",
      stagger: 0.13,
      scrollTrigger: { trigger: group, start: "top 88%" },
    });
  });

  // Clip-path wipe + image settle
  qa("[data-clip]").forEach((el) => {
    const tl = gsap.timeline({ scrollTrigger: { trigger: el, start: "top 85%" } });
    tl.fromTo(el, { clipPath: "inset(100% 0% 0% 0% round 28px)" }, { clipPath: "inset(0% 0% 0% 0% round 28px)", duration: 1.4, ease: "expo.inOut" });
    const img = el.querySelector("img");
    if (img) tl.from(img, { scale: 1.4, yPercent: 8, duration: 1.9, ease: "expo.out" }, 0.25);
  });

  qa("[data-count]").forEach((el) => {
    const end = parseFloat(el.dataset.count ?? "0");
    const o = { v: 0 };
    el.textContent = "0.0";
    gsap.to(o, {
      v: end,
      duration: 2.2,
      ease: "power3.out",
      scrollTrigger: { trigger: el, start: "top 90%" },
      onUpdate: () => (el.textContent = o.v.toFixed(1)),
    });
  });

  qa("[data-stars]").forEach((s) =>
    gsap.from(s.children, { scale: 0, rotation: -140, duration: 0.8, ease: "back.out(3)", stagger: 0.07, scrollTrigger: { trigger: s, start: "top 92%" } }),
  );

  const checks = qa("[data-check-item]");
  if (checks.length) {
    const st = { trigger: checks[0], start: "top 88%" };
    gsap.from(checks, { x: 50 * sign, autoAlpha: 0, duration: 1.1, ease: "expo.out", stagger: 0.13, scrollTrigger: st });
    gsap.from(checks.map((c) => c.querySelector("[data-check-icon]")), {
      scale: 0,
      rotation: -180 * sign,
      duration: 0.9,
      ease: "back.out(2.5)",
      stagger: 0.13,
      delay: 0.2,
      scrollTrigger: st,
    });
  }

  // Final CTA grows from an inset card to full-bleed
  qa("[data-expand]").forEach((el) =>
    gsap.fromTo(el, { clipPath: "inset(6% 4% 0% 4% round 48px)" }, {
      clipPath: "inset(0% 0% 0% 0% round 0px)",
      ease: "none",
      scrollTrigger: { trigger: el, start: "top bottom", end: "top 20%", scrub: true },
    }),
  );

  // Footer giant wordmark
  qa("[data-footer-word]").forEach((el) => {
    const letters = isLatin(el.textContent ?? "");
    const split = SplitText.create(el, { type: letters ? "chars" : "words", aria: splitAria(el) });
    gsap.from(letters ? split.chars : split.words, {
      yPercent: 110,
      ease: "none",
      stagger: 0.04,
      scrollTrigger: { trigger: el, start: "top bottom", end: "bottom bottom", scrub: 0.6 },
    });
  });

  // Velocity-reactive marquee
  qa("[data-marquee]").forEach((section) => {
    const rows = qa("[data-marquee-row]", section);
    const strips = rows.map((r) => r.parentElement as HTMLElement);
    const loops = rows.map((row) => {
      const rev = row.dataset.marqueeRow === "reverse";
      const tw = gsap.fromTo(row, { xPercent: rev ? -50 : 0 }, { xPercent: rev ? 0 : -50, duration: 34, ease: "none", repeat: -1 });
      tw.totalTime(tw.duration() * 50); // lets it run backwards when scrolling up
      return tw;
    });
    const skews = strips.map((s) => gsap.quickTo(s, "skewX", { duration: 0.4, ease: "power3.out" }));
    const settle = gsap.delayedCall(0.18, () => skews.forEach((s) => s(0))).pause();
    ScrollTrigger.create({
      trigger: section,
      start: "top bottom",
      end: "bottom top",
      onUpdate: (self) => {
        const v = self.getVelocity();
        const dir = self.direction;
        const boost = Math.min(Math.abs(v) / 220, 7);
        loops.forEach((tw) => {
          gsap.killTweensOf(tw);
          gsap.timeline()
            .to(tw, { timeScale: dir * (1 + boost), duration: 0.15 })
            .to(tw, { timeScale: dir, duration: 1.4, ease: "power2.out" });
        });
        skews.forEach((s) => s(gsap.utils.clamp(-9, 9, v / -260)));
        settle.restart(true);
      },
    });
    disposers.push(() => settle.kill());
  });
}

/* ───────────────────────────── Pointer (desktop only) ───────────────────────────── */
function on<K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, type: K, fn: (e: HTMLElementEventMap[K]) => void, disposers: Disposer[]) {
  el.addEventListener(type, fn as EventListener, { passive: true });
  disposers.push(() => el.removeEventListener(type, fn as EventListener));
}

function buildPointer(root: HTMLElement, disposers: Disposer[]) {
  const qa = (s: string) => Array.from(root.querySelectorAll<HTMLElement>(s));

  // Custom cursor: snappy dot + lagging ring that swells over interactive things
  const dot = root.querySelector<HTMLElement>("[data-cursor-dot]");
  const ring = root.querySelector<HTMLElement>("[data-cursor-ring]");
  if (dot && ring) {
    gsap.set([dot, ring], { display: "block", autoAlpha: 0 });
    const dx = gsap.quickTo(dot, "x", { duration: 0.1, ease: "power3" });
    const dy = gsap.quickTo(dot, "y", { duration: 0.1, ease: "power3" });
    const rx = gsap.quickTo(ring, "x", { duration: 0.55, ease: "power3" });
    const ry = gsap.quickTo(ring, "y", { duration: 0.55, ease: "power3" });
    let shown = false;
    on(window, "pointermove", (e) => {
      if (!shown) {
        shown = true;
        gsap.to([dot, ring], { autoAlpha: 1, duration: 0.3 });
      }
      dx(e.clientX); dy(e.clientY); rx(e.clientX); ry(e.clientY);
      const hot = (e.target as Element | null)?.closest?.("a, button, [data-tilt]");
      ring.classList.toggle("is-hot", !!hot);
    }, disposers);
    const hide = () => {
      shown = false;
      gsap.to([dot, ring], { autoAlpha: 0, duration: 0.3 });
    };
    document.documentElement.addEventListener("pointerleave", hide);
    disposers.push(() => document.documentElement.removeEventListener("pointerleave", hide));
  }

  // Magnetic buttons
  qa("[data-magnetic]").forEach((el) => {
    const xTo = gsap.quickTo(el, "x", { duration: 0.8, ease: "elastic.out(1, 0.4)" });
    const yTo = gsap.quickTo(el, "y", { duration: 0.8, ease: "elastic.out(1, 0.4)" });
    on(el, "pointermove", (e) => {
      const r = el.getBoundingClientRect();
      xTo((e.clientX - (r.left + r.width / 2)) * 0.35);
      yTo((e.clientY - (r.top + r.height / 2)) * 0.45);
    }, disposers);
    on(el, "pointerleave", () => { xTo(0); yTo(0); }, disposers);
  });

  // Tilt + spotlight cards
  qa("[data-tilt]").forEach((el) => {
    gsap.set(el, { transformPerspective: 900 });
    const rx = gsap.quickTo(el, "rotationX", { duration: 0.6, ease: "power3" });
    const ry = gsap.quickTo(el, "rotationY", { duration: 0.6, ease: "power3" });
    on(el, "pointermove", (e) => {
      const r = el.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width;
      const py = (e.clientY - r.top) / r.height;
      ry((px - 0.5) * 12);
      rx((0.5 - py) * 12);
      el.style.setProperty("--mx", `${px * 100}%`);
      el.style.setProperty("--my", `${py * 100}%`);
    }, disposers);
    on(el, "pointerleave", () => { rx(0); ry(0); }, disposers);
  });

  // Spotlight that follows the pointer across a section
  qa("[data-spotlight]").forEach((el) =>
    on(el, "pointermove", (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--sx", `${e.clientX - r.left}px`);
      el.style.setProperty("--sy", `${e.clientY - r.top}px`);
    }, disposers),
  );

  // Hero mouse parallax
  const hero = root.querySelector<HTMLElement>("[data-hero]");
  if (hero) {
    const layers = qa("[data-depth]").map((el) => ({
      d: parseFloat(el.dataset.depth ?? "0"),
      both: el.hasAttribute("data-depth-y"),
      x: gsap.quickTo(el, "x", { duration: 1.4, ease: "power3" }),
      y: gsap.quickTo(el, "y", { duration: 1.4, ease: "power3" }),
    }));
    on(hero, "pointermove", (e) => {
      const r = hero.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width - 0.5;
      const ny = (e.clientY - r.top) / r.height - 0.5;
      layers.forEach((l) => {
        l.x(nx * l.d * 2);
        if (l.both) l.y(ny * l.d * 2);
      });
    }, disposers);
  }
}
