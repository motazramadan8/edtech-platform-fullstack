import { useTranslation } from "react-i18next";
import { SITE_CONFIG } from "@/constants/siteConfig";

export function SocialLinks() {
  const { t } = useTranslation();
  if (!SITE_CONFIG.social.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-x-3">
      {SITE_CONFIG.social.map(([network, url]) => {
        const label = t(`contactLinks.${network}`);
        return <a key={network} href={url} target="_blank" rel="noopener noreferrer" aria-label={label}>{label}</a>;
      })}
    </span>
  );
}
