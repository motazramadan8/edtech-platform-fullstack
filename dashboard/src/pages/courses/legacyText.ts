import { t } from "@/i18n";
import { useStaffUiVersion } from "@/lib/uiVersion";

/** The current (v1) course editor keeps its English words; inside the v2 shell they follow the dashboard language. */
export function useLegacyText() {
  const v2 = useStaffUiVersion() === "v2";
  return (key: string, en: string) => (v2 ? t(`courseEditor.${key}`) : en);
}

/** The current screens set the editor's top bar title in the serif; inside the v2 shell it takes the dashboard's font. */
export function useLegacyTitleFont() {
  return useStaffUiVersion() === "v2" ? undefined : "font-[Marion]";
}
