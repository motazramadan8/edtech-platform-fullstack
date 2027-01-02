/** Settings > Student devices (signed feature `device_limit`): the academy's number and what happens over it. */
import { useState } from "react";
import { Smartphone } from "lucide-react";
import { WriteAction } from "@/components/WriteAction";
import { Alert, Btn, Card, Field, Muted, Select, Status } from "@/components/kit/ui";
import { t } from "@/i18n";
import { DEVICE_NUMBERS, toLimit } from "@/lib/deviceLimit";
import { apiErrorMessage } from "@/services/academicApi";
import {
  useGetDeviceLimitSettingsQuery, useUpdateDeviceLimitSettingsMutation, type DeviceLimitSettings, type OverLimit,
} from "@/services/devicesApi";

export function DeviceLimitPanel({ canChange }: { canChange: boolean }) {
  const { data, error: loadError } = useGetDeviceLimitSettingsQuery();
  const [update, { isLoading: saving }] = useUpdateDeviceLimitSettingsMutation();
  const [draft, setDraft] = useState<Partial<DeviceLimitSettings>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const value = data && { ...data, ...draft };

  function edit(change: Partial<DeviceLimitSettings>) { setSaved(false); setDraft((d) => ({ ...d, ...change })); }
  async function save() {
    if (!value) return;
    setError(null);
    try { await update(value).unwrap(); setDraft({}); setSaved(true); }
    catch (err) { setError(apiErrorMessage(err, t("devices.saveFailed"))); }
  }

  return (
    <div data-panel="device-limit" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Smartphone size={17} aria-hidden="true" className="text-ui-primary-ink" />
        <h2 className="m-0 font-ui-display text-base font-semibold">{t("devices.settingsTitle")}</h2>
      </div>
      <Muted className="max-w-3xl leading-relaxed">{t("devices.settingsHint")}</Muted>
      <Alert message={error ?? (loadError ? apiErrorMessage(loadError, t("devices.loadFailed")) : null)} />
      {value && (
        <Card className="flex max-w-xl flex-col gap-4 p-5">
          <Field label={t("devices.number")} hint={t("devices.numberHint")}>
            <Select value={value.limit ?? ""} disabled={!canChange} onChange={(e) => edit({ limit: toLimit(e.target.value) })}>
              <option value="">{t("devices.noLimit")}</option>
              {DEVICE_NUMBERS.map((n) => <option key={n} value={n}>{t("devices.count", { count: n })}</option>)}
            </Select>
          </Field>
          <Field label={t("devices.overLimit")} hint={t(`devices.overLimitHint.${value.over_limit}`)}>
            <Select value={value.over_limit} disabled={!canChange || value.limit === null} onChange={(e) => edit({ over_limit: e.target.value as OverLimit })}>
              <option value="REFUSE">{t("devices.refuse")}</option>
              <option value="REPLACE">{t("devices.replace")}</option>
            </Select>
          </Field>
          {canChange && (
            <div className="flex items-center gap-3">
              <WriteAction><Btn tone="primary" disabled={saving || !Object.keys(draft).length} onClick={save}>{t("devices.save")}</Btn></WriteAction>
              <Status>{saved ? t("devices.saved") : null}</Status>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
