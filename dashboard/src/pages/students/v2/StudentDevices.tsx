/**
 * The student's devices on the profile (signed feature `device_limit`): the list with Remove, the student's own number, and
 * how often a device was signed out automatically. Nothing is drawn, or asked for, while the feature is off or when the
 * viewer may not see this student's devices.
 */
import { useState } from "react";
import { Laptop, Smartphone, Tablet } from "lucide-react";
import { WriteAction } from "@/components/WriteAction";
import { Alert, Btn, Card, CardTitle, Field, Muted, Select, Table, type Column } from "@/components/kit/ui";
import { t } from "@/i18n";
import { formatDate } from "@/lib/academic";
import { useConfirm } from "@/lib/confirm";
import { DEVICE_NUMBERS, toLimit } from "@/lib/deviceLimit";
import { useFeature } from "@/lib/features";
import { apiErrorMessage } from "@/services/academicApi";
import {
  useGetStudentDevicesQuery, useRemoveStudentDeviceMutation, useSetStudentDeviceLimitMutation, type StudentDevice,
} from "@/services/devicesApi";

const ICON = { phone: Smartphone, tablet: Tablet, laptop: Laptop, "": Smartphone };
const kindLabel = (d: StudentDevice) => t(`devices.kind.${d.kind || "unknown"}`);

export function StudentDevices({ userId }: { userId: number }) {
  return useFeature("device_limit") ? <DevicesCard userId={userId} /> : null;
}

function DevicesCard({ userId }: { userId: number }) {
  const { data } = useGetStudentDevicesQuery(userId);
  const [setLimit, { isLoading: saving }] = useSetStudentDeviceLimitMutation();
  const [remove] = useRemoveStudentDeviceMutation();
  const confirm = useConfirm();
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!data) return null;

  async function run(action: Promise<unknown>) {
    setError(null);
    try { await action; setPicked(null); } catch (err) { setError(apiErrorMessage(err, t("devices.saveFailed"))); }
  }
  async function removeDevice(d: StudentDevice) {
    if (await confirm({ title: t("devices.removeTitle"), message: t("devices.removeMessage"), confirmLabel: t("devices.remove") })) {
      await run(remove({ userId, deviceId: d.id }).unwrap());
    }
  }

  const current = String(data.limit ?? "");
  const academy = data.academy_limit === null ? t("devices.noLimit") : t("devices.count", { count: data.academy_limit });
  const columns: Column<StudentDevice>[] = [
    { key: "kind", header: t("devices.device"), cell: (d) => {
      const Icon = ICON[d.kind];
      return <span className="inline-flex items-center gap-2 font-medium"><Icon size={15} aria-hidden="true" className="text-ui-ink-muted" />{kindLabel(d)}</span>;
    } },
    { key: "first", header: t("devices.firstSeen"), className: "whitespace-nowrap", cell: (d) => formatDate(d.first_seen, false) },
    { key: "last", header: t("devices.lastSeen"), className: "whitespace-nowrap", cell: (d) => formatDate(d.last_seen) },
    ...(data.can_change ? [{ key: "remove", header: <span className="sr-only">{t("devices.remove")}</span>, cell: (d: StudentDevice) => (
      <WriteAction><Btn size="sm" tone="danger" onClick={() => removeDevice(d)}>{t("devices.remove")}</Btn></WriteAction>
    ) }] : []),
  ];

  return (
    <Card>
      <CardTitle><span className="inline-flex items-center gap-2"><Smartphone size={16} className="text-ui-primary-ink" aria-hidden="true" />{t("devices.title")}</span></CardTitle>
      <div className="flex flex-col gap-3 p-5">
        <Alert message={error} />
        <Table caption={t("devices.title")} columns={columns} rows={data.devices} rowKey={(d) => d.id} empty={t("devices.none")} />
        {data.automatic_sign_outs_30d > 0 && <Muted>{t("devices.automatic", { count: data.automatic_sign_outs_30d })}</Muted>}
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <Field label={t("devices.ownNumber")}>
              <Select value={picked ?? current} disabled={!data.can_change} onChange={(e) => setPicked(e.target.value)}>
                <option value="">{t("devices.asAcademy", { number: academy })}</option>
                {DEVICE_NUMBERS.map((n) => <option key={n} value={n}>{t("devices.count", { count: n })}</option>)}
              </Select>
            </Field>
          </div>
          {data.can_change && (
            <WriteAction>
              <Btn disabled={saving || picked === null || picked === current}
                onClick={() => run(setLimit({ userId, limit: toLimit(picked ?? "") }).unwrap())}>{t("devices.save")}</Btn>
            </WriteAction>
          )}
        </div>
      </div>
    </Card>
  );
}
