import { useEffect, useRef, useState } from 'react';
import CurvedLoop from "../reactbits/CurvedLoop/CurvedLoop";
import { AnchorIcon } from "./icons/AnchorIcon";

const VIDEOS = [
  '/videos/BIG-BEN-TO-DOVER.mp4',
  '/videos/DOVER-TO-BIG-BEN.mp4',
];
const HOLD_MS  = 2800; // freeze on last frame between videos
const FADE_MS  = 900;  // crossfade duration

const VIDEO_STYLE: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  filter: 'brightness(0.55) contrast(1.08) saturate(0.82)',
  transition: `opacity ${FADE_MS}ms ease`,
};

export default function HeroSection() {
  // Two stacked video elements — we crossfade between them
  const refA   = useRef<HTMLVideoElement>(null);
  const refB   = useRef<HTMLVideoElement>(null);
  const [slot, setSlot] = useState<0 | 1>(0); // which slot is currently "on-top"
  const holdRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Helper: return ref for slot index
  const slotRef = (s: 0 | 1) => (s === 0 ? refA : refB);

  useEffect(() => {
    // Preload video B silently so first switch is instant
    const b = refB.current;
    if (b) { b.src = VIDEOS[1]; b.load(); }

    // Start video A
    const a = refA.current;
    if (!a) return;
    a.src = VIDEOS[0];
    a.load();
    a.play().catch(() => {});
  }, []);

  useEffect(() => {
    const active   = slotRef(slot).current;
    const inactive = slotRef(slot === 0 ? 1 : 0).current;
    if (!active || !inactive) return;

    const onEnded = () => {
      // Last frame of active video freezes here during hold period
      holdRef.current = setTimeout(() => {
        // Inactive element has already been preloaded — play it
        inactive.play().catch(() => {});

        // Crossfade: bring inactive to front
        setSlot(s => (s === 0 ? 1 : 0));

        // While the new video plays, preload the next one back into
        // the now-hidden element so the NEXT switch is also seamless
        const nextVideoSrc = VIDEOS[slot === 0 ? 0 : 1]; // slot is stale closure; we want current active's video src
        setTimeout(() => {
          // active is now the "behind" layer — reload it with the following video
          active.src = nextVideoSrc;
          active.load();
        }, FADE_MS + 200); // wait for crossfade to finish before touching it
      }, HOLD_MS);
    };

    active.addEventListener('ended', onEnded);
    return () => {
      active.removeEventListener('ended', onEnded);
      if (holdRef.current) clearTimeout(holdRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot]);

  return (
    <section
      id="hero"
      className="relative h-screen overflow-hidden"
      style={{ background: "#010d1c" }}
    >
      {/* ── Video A ──────────────────────────────────────────────── */}
      <video
        ref={refA}
        muted
        playsInline
        style={{ ...VIDEO_STYLE, opacity: slot === 0 ? 1 : 0, zIndex: slot === 0 ? 2 : 1 }}
      />

      {/* ── Video B ──────────────────────────────────────────────── */}
      <video
        ref={refB}
        muted
        playsInline
        style={{ ...VIDEO_STYLE, opacity: slot === 1 ? 1 : 0, zIndex: slot === 1 ? 2 : 1 }}
      />

      {/* ── Top fade — navbar ────────────────────────────────────── */}
      <div
        className="absolute top-0 left-0 right-0 pointer-events-none"
        style={{
          height: "200px",
          zIndex: 4,
          background: "linear-gradient(to bottom, rgba(1,8,20,0.72) 0%, transparent 100%)",
        }}
      />

      {/* ── Bottom gradient — blends into next section ───────────── */}
      <div
        className="absolute bottom-0 left-0 right-0 pointer-events-none"
        style={{
          height: "52%",
          zIndex: 4,
          background:
            "linear-gradient(to top, #021732 0%, rgba(2,23,50,0.88) 38%, transparent 100%)",
        }}
      />

      {/* ── Logo + badge ─────────────────────────────────────────── */}
      {/* <div
        className="absolute flex flex-col items-center gap-2 animate-fade-up"
        style={{ top: "88px", left: "50%", transform: "translateX(-50%)", zIndex: 6, animationDelay: "0.05s" }}
        dir="rtl"
      >
        <img
          src="/logos/logo-original.png"
          alt="Captain English"
          className="h-11 w-auto object-contain"
          style={{ filter: "drop-shadow(0 0 18px rgba(100,155,210,0.38))" }}
        />
        <div className="section-badge">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/>
            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
          </svg>
          <span>منصة الثانوية العامة الأولى في مصر</span>
        </div>
      </div> */}

      {/* ── Paragraph + buttons ──────────────────────────────────── */}
      <div
        className="absolute inset-0 flex flex-col justify-end pb-28 px-6 sm:px-12 lg:px-20"
        style={{ zIndex: 5 }}
        dir="rtl"
      >
        <div className="max-w-md animate-fade-up" style={{ animationDelay: "0.16s" }}>
          <p
            className="text-[#9CCBE6]/80 leading-relaxed mb-7"
            style={{ fontSize: "clamp(0.95rem, 1.4vw, 1.1rem)" }}
          >
            منصة متكاملة لطلاب الثانوية العامة في مصر —{" "}
            <span className="text-[#9CCBE6]/95">فيديوهات، تمارين تفاعلية، واختبارات</span>
          </p>
          <div className="flex flex-row gap-3">
            <a
              href="/register"
              className="btn-gold px-8 py-3.5 text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <AnchorIcon />
              ابدأ رحلتك الآن
            </a>
            <a
              href="#grades"
              className="btn-outline px-7 py-3.5 text-sm font-semibold inline-block cursor-pointer"
            >
              اعرف أكثر
            </a>
          </div>
        </div>
      </div>

      {/* ── Stats bar ────────────────────────────────────────────── */}
      <div
        className="absolute left-0 right-0 animate-fade-up"
        style={{ bottom: "28px", zIndex: 6, animationDelay: "0.38s" }}
        dir="rtl"
      >
        <div className="flex items-center justify-center">
          {[
            { num: "+10,000", label: "طالب مسجّل"   },
            { num: "+500",    label: "درس متاح"     },
            { num: "60/60",   label: "هدفنا الوحيد" },
          ].map((stat, i) => (
            <div key={stat.label} className="flex items-center">
              {i > 0 && (
                <div className="w-px h-8 mx-10 sm:mx-14 bg-gradient-to-b from-transparent via-[rgba(152,184,212,0.18)] to-transparent" />
              )}
              <div className="text-center">
                <div className="font-display text-xl sm:text-2xl font-black leading-none shimmer-text">
                  {stat.num}
                </div>
                <div className="text-[#9CCBE6]/32 text-[10px] mt-1 tracking-wide">{stat.label}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Marquee ──────────────────────────────────────────────── */}
      <div
        className="absolute bottom-5 left-0 right-0 pointer-events-none overflow-hidden"
        style={{ zIndex: 6 }}
      >
        <CurvedLoop
          marqueeText="استوعب المنهج • وفّر في الوقت • احصل على الدرجة النهائية • "
          speed={2}
          curveAmount={60}
          direction="left"
          interactive={false}
          className="text-[#377EA3]/18 font-semibold text-xs"
        />
      </div>

      {/* ── Scroll indicator ─────────────────────────────────────── */}
      <div
        className="absolute bottom-2 left-1/2 -translate-x-1/2 flex flex-col items-center"
        style={{ zIndex: 7 }}
      >
        <svg width="14" height="20" viewBox="0 0 18 26" fill="none" className="animate-bounce" style={{ animationDuration: "2s" }}>
          <polygon points="9,1 12,13 9,11 6,13" fill="rgba(152,184,212,0.28)" />
          <polygon points="9,25 12,13 9,15 6,13" fill="rgba(156,203,230,0.10)" />
        </svg>
      </div>
    </section>
  );
}
