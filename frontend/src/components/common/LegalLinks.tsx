import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

/** The public legal pages, in footer order. */
const LEGAL_LINKS = [
  { to: "/terms", label: "legal.links.terms" },
  { to: "/privacy", label: "legal.links.privacy" },
  { to: "/return-policy", label: "legal.links.returns" },
] as const;

/** A row of links to the legal pages (landing footers, the foot of each legal page). */
export function LegalLinks({ className, linkClassName }: { className?: string; linkClassName?: string }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("legal.links.label")} data-legal-links className={cn("flex flex-wrap items-center justify-center gap-x-4 gap-y-1", className)}>
      {LEGAL_LINKS.map(({ to, label }) => (
        <Link key={to} to={to} className={cn("underline-offset-4 hover:underline", linkClassName)}>{t(label)}</Link>
      ))}
    </nav>
  );
}
