import Crosshair from '../reactbits/Crosshair/Crosshair';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export default function TargetSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const [isAiming, setIsAiming] = useState(false);
  const { t } = useTranslation();

  return (
    <section
      ref={sectionRef}
      className="relative h-screen flex flex-col items-center justify-center overflow-hidden"
      style={{ background: 'var(--lp-bg)', transition: 'background 0.4s ease' }}
    >
      <Crosshair color={isAiming ? '#C9922A' : '#377EA3'} containerRef={sectionRef} targeted={isAiming} />

      {/* Full-width horizontal line */}
      <div
        className="absolute end-0 start-0 h-px pointer-events-none transition-all duration-500"
        style={{
          top: '50%',
          background: isAiming
            ? 'linear-gradient(90deg, transparent, rgba(201,146,42,0.35) 20%, rgba(201,146,42,0.35) 80%, transparent)'
            : 'linear-gradient(90deg, transparent, rgba(55,126,163,0.25) 20%, rgba(55,126,163,0.25) 80%, transparent)',
        }}
      />

      {/* Full-height vertical line */}
      <div
        className="absolute top-0 bottom-0 w-px pointer-events-none transition-all duration-500"
        style={{
          left: '50%',
          background: isAiming
            ? 'linear-gradient(180deg, transparent, rgba(201,146,42,0.35) 20%, rgba(201,146,42,0.35) 80%, transparent)'
            : 'linear-gradient(180deg, transparent, rgba(55,126,163,0.25) 20%, rgba(55,126,163,0.25) 80%, transparent)',
        }}
      />

      {/* Decorative rings */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        {[260, 400, 560].map((size, i) => (
          <div
            key={size}
            className="absolute rounded-full border transition-all duration-500"
            style={{
              width: size,
              height: size,
              borderColor: isAiming
                ? `rgba(201,146,42,${0.15 - i * 0.04})`
                : `rgba(55,126,163,${0.10 - i * 0.025})`,
            }}
          />
        ))}
      </div>

      <div className="relative z-10 flex flex-col items-center text-center px-4">
        {/* Badge — centered above the number */}
        <div className="section-badge mb-8 pointer-events-none">
          <span>🎯</span>
          <span>{isAiming ? t('landing.target.aimed') : t('landing.target.badge')}</span>
        </div>

        {/* Interactive 60/60 target — standalone, centered */}
        <div
          className="relative cursor-crosshair mb-8"
          onMouseEnter={() => setIsAiming(true)}
          onMouseLeave={() => setIsAiming(false)}
          style={{ width: 'clamp(280px, 40vw, 500px)', height: 'clamp(120px, 18vw, 200px)' }}
        >
          {/* 60/60 numbers */}
          <div
            className="absolute inset-0 flex items-center justify-center gap-2 sm:gap-4 transition-all duration-500"
            style={{
              opacity: isAiming ? 0 : 1,
              transform: isAiming ? 'scale(0.85)' : 'scale(1)',
            }}
          >
            <span
              className="font-display font-black leading-none"
              style={{
                fontSize: 'clamp(5rem, 12vw, 10rem)',
                color: 'var(--lp-text-h)',
              }}
            >
              60
            </span>
            <span
              className="font-display font-black leading-none text-gold"
              style={{ fontSize: 'clamp(3.5rem, 8vw, 7rem)' }}
            >
              /
            </span>
            <span
              className="font-display font-black leading-none shimmer-text"
              style={{ fontSize: 'clamp(5rem, 12vw, 10rem)' }}
            >
              60
            </span>
          </div>

          {/* Captain English logo — shown on hover */}
          <div
            className="absolute inset-0 flex items-center justify-center transition-all duration-500"
            style={{
              opacity: isAiming ? 1 : 0,
              transform: isAiming ? 'scale(1.05)' : 'scale(0.8)',
            }}
          >
            <div className="relative">
              <div
                className="absolute inset-0 rounded-full blur-2xl"
                style={{ background: 'rgba(201,146,42,0.3)', transform: 'scale(1.5)' }}
              />
              <img
                src="/logos/logo-original.png"
                alt="Captain English"
                className="relative w-40 h-40 sm:w-52 sm:h-52 object-contain drop-shadow-2xl"
              />
            </div>
          </div>
        </div>

        {/* Thin gold divider */}
        <div
          className="w-16 h-px mb-6 transition-all duration-500"
          style={{ background: isAiming ? '#C9922A' : 'rgba(55,126,163,0.5)' }}
        />

        <h2 className="text-xl sm:text-3xl font-bold mb-3 pointer-events-none transition-all duration-300"
          style={{ color: 'var(--lp-text-h)' }}>
          {isAiming ? t('landing.target.headingAiming') : t('landing.target.heading')}
        </h2>
        <p className="text-base max-w-lg mx-auto pointer-events-none" style={{ color: 'var(--lp-text-body)' }}>
          {isAiming
            ? t('landing.target.bodyAiming')
            : t('landing.target.body')}
        </p>

        <p className="text-xs mt-6 pointer-events-none animate-pulse" style={{ color: 'var(--lp-text-muted)' }}>
          {t('landing.target.hint')}
        </p>
      </div>
    </section>
  );
}
