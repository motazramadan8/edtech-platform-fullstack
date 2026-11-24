import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTheme } from "@/hooks/useTheme";
import { useTranslation } from "react-i18next";

interface LegalLayoutProps {
  title: string;
  updatedAt: string;
  children: ReactNode;
}

export default function LegalLayout({ title, updatedAt, children }: LegalLayoutProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();

  return (
    <div
      className={`${isDark ? "dark" : ""} min-h-screen`}
      style={{ background: "var(--lp-bg)", transition: "background 0.4s ease" }}
    >
      <div className="max-w-3xl mx-auto px-4 py-16 sm:py-20">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-sm mb-10 hover:text-gold transition-colors duration-200"
          style={{ color: "var(--lp-text-muted)" }}
        >
          <span aria-hidden="true" className="ltr:rotate-180 inline-block">→</span>
          {t('common.backHome')}
        </Link>

        <h1
          className="font-display font-black text-3xl sm:text-4xl mb-2"
          style={{ color: "var(--lp-text-h)" }}
        >
          {title}
        </h1>
        <p className="text-xs mb-10" style={{ color: "var(--lp-text-muted)" }}>
          {t('legal.lastUpdated', { date: updatedAt })}
        </p>

        <div
          className="space-y-8 leading-relaxed text-sm sm:text-base"
          style={{ color: "var(--lp-text-body)" }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
