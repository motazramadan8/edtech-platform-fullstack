import { useState, useEffect } from "react";
import Ballpit from "../reactbits/Ballpit/Ballpit";
import { Button } from "@/components/ui/button";
import { useTranslation } from "react-i18next";

export default function NewYearModal() {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 800);
    return () => clearTimeout(timer);
  }, []);

  const handleClose = () => {
    setClosing(true);
    setTimeout(() => setVisible(false), 500);
  };

  if (!visible) return null;

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
      style={{
        background: "rgba(2,23,50,0.85)",
        backdropFilter: "blur(8px)",
        opacity: closing ? 0 : 1,
        transition: "opacity 0.5s ease",
      }}
      onClick={handleClose}
    >
      <div
        className="relative w-[95vw] max-w-4xl rounded-3xl overflow-hidden"
        style={{
          background:
            "linear-gradient(135deg, #071e38 0%, #0d2744 50%, #071e38 100%)",
          border: "1px solid rgba(201,146,42,0.3)",
          boxShadow:
            "0 0 80px rgba(201,146,42,0.15), 0 0 160px rgba(25,78,107,0.2)",
          transform: closing ? "scale(0.9)" : "scale(1)",
          transition: "transform 0.5s ease",
          maxHeight: "90vh",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Gold top accent */}
        <div
          className="absolute top-0 end-0 start-0 h-0.5"
          style={{
            background:
              "linear-gradient(90deg, transparent, #C9922A, transparent)",
          }}
        />

        {/* Ballpit background */}
        <div className="absolute inset-0 z-0 pointer-events-none">
          <Ballpit
            count={80}
            gravity={0.4}
            friction={0.92}
            wallBounce={0.95}
            followCursor={true}
            colors={[0xc9922a, 0xe8b84b, 0x9ccbe6, 0x377ea3, 0xf2f2f2]}
          />
        </div>

        {/* Overlay for readability */}
        <div
          className="absolute inset-0 z-[1]"
          style={{ background: "rgba(7,30,56,0.65)" }}
        />

        {/* Content */}
        <div className="relative z-10 flex flex-col items-center text-center px-8 py-14">
          {/* Close button */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleClose}
            className="absolute top-4 end-4 w-9 h-9 rounded-full p-0 transition-all duration-200 hover:scale-110 text-gold-light hover:text-gold border border-gold/30 bg-gold/15 hover:bg-gold/25"
          >
            ✕
          </Button>

          {/* Logo */}
          <div className="relative mb-6">
            <div
              className="absolute inset-0 rounded-full blur-3xl"
              style={{
                background: "rgba(201,146,42,0.2)",
                transform: "scale(1.8)",
              }}
            />
            <img
              src="/logos/logo-original.png"
              alt="Captain English"
              className="relative w-28 h-28 object-contain animate-float"
            />
          </div>

          {/* Badge */}
          <div className="section-badge mb-5">
            <span>🎊</span>
            <span>{t('landing.newYear.badge')}</span>
            <span>🎊</span>
          </div>

          <h2 className="text-3xl sm:text-5xl font-black text-[#F2F2F2] mb-3 leading-tight">
            {t('landing.newYear.heading')}
            <br />
            <span className="text-gold font-display">{t('landing.newYear.headingAccent')}</span>
          </h2>

          <p className="text-[#9CCBE6]/70 text-base sm:text-lg max-w-lg mb-8 leading-relaxed">
            {t('landing.newYear.body1')} Captain English — {t('landing.newYear.body2')} 60/60
          </p>

          {/* Stats */}
          <div
            className="flex items-center gap-8 mb-10 px-6 py-4 rounded-2xl"
            style={{
              background: "rgba(201,146,42,0.08)",
              border: "1px solid rgba(201,146,42,0.2)",
            }}
          >
            {[
              { num: "+10,000", label: t('landing.stats.students') },
              { num: "+500", label: t('landing.stats.lessons') },
              { num: "60/60", label: t('landing.stats.goal') },
            ].map((stat, i) => (
              <div key={stat.label} className="flex items-center gap-8">
                <div className="text-center">
                  <div className="font-display text-xl font-black text-gold">
                    {stat.num}
                  </div>
                  <div className="text-[#9CCBE6]/50 text-xs">{stat.label}</div>
                </div>
                {i < 2 && <div className="w-px h-6 bg-[#194E6B]" />}
              </div>
            ))}
          </div>

          {/* CTAs */}
          <div className="flex flex-col sm:flex-row gap-4">
            <a
              href="/register"
              className="btn-gold px-10 py-4 text-base font-bold inline-block"
              onClick={handleClose}
            >
              {t('landing.newYear.registerFree')}
            </a>
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              className="btn-outline px-10 py-4 text-base font-semibold h-auto"
            >
              {t('landing.newYear.explore')}
            </Button>
          </div>
        </div>

        {/* Gold bottom accent */}
        <div
          className="absolute bottom-0 end-0 start-0 h-0.5"
          style={{
            background:
              "linear-gradient(90deg, transparent, #C9922A, transparent)",
          }}
        />
      </div>
    </div>
  );
}
