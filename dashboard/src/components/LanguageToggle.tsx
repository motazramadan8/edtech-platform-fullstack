import { Languages } from "lucide-react";
import { currentLanguage, switchLanguage, t } from "@/i18n";

/** English ⇄ العربية. Reloads the page (see i18n/index.ts). */
export function LanguageToggle({ compact = false }: { compact?: boolean }) {
  const next = currentLanguage() === "ar" ? "en" : "ar";
  return (
    <button
      type="button"
      onClick={switchLanguage}
      title={t("common.switchLanguage")}
      aria-label={t("common.switchLanguage")}
      className="btn-secondary"
      style={{ padding: compact ? "6px 8px" : "6px 10px", fontSize: 12, gap: 6 }}
    >
      <Languages size={13} />
      <span lang={next}>{next === "ar" ? "العربية" : "English"}</span>
    </button>
  );
}
