import { t } from "@/i18n";
import { useStaffUiVersion } from "@/lib/uiVersion";

/** The current (v1) course editor keeps its English words; inside the v2 shell they follow the dashboard language. */
export function useLegacyText() {
  const v2 = useStaffUiVersion() === "v2";
  return (key: string, en: string) => (v2 ? t(`courseEditor.${key}`) : en);
}
