/**
 * Request more minutes (screen 58): the packs and prices come from GET dashboard/speaking/packs/ (Khatwa sets them per
 * client in the control panel; nothing is hard-coded here), an optional note, and a request that Khatwa approves
 * before any minutes are added. Nothing is charged automatically.
 */
import { useRef, useState } from "react";
import { Info } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Alert, Btn, Field, Textarea } from "@/components/kit/ui";
import { Dialog } from "@/components/kit/list";
import { WriteAction } from "@/components/WriteAction";
import { apiErrorMessage } from "@/services/academicApi";
import { useCreateSpeakingExtraRequestMutation, useGetSpeakingPacksQuery, type SpeakingPack } from "@/services/speakingApi";
import { fmt, priceText } from "./format";

const packKey = (p: SpeakingPack) => p.id ?? String(p.minutes);
const newKey = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, "0")).join("");

export function RequestMinutesDialog({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const { data, isLoading, refetch } = useGetSpeakingPacksQuery(undefined, { refetchOnMountOrArgChange: true });
  const packs = data?.results ?? [];
  const [send, { isLoading: sending }] = useCreateSpeakingExtraRequestMutation();
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pack = packs.find((p) => packKey(p) === picked) ?? packs[0];

  const sent = useRef({ what: "", key: "" });   // the same request sent again keeps its key: one request, not two

  async function submit() {
    if (!pack) return;
    setError(null);
    try {
      const what = `${packKey(pack)}|${note.trim()}`;
      if (sent.current.what !== what) sent.current = { what, key: newKey() };
      await send({ pack_id: pack.id ?? undefined, minutes: pack.minutes, note: note.trim() || undefined, key: sent.current.key, price_usd: pack.price_usd ?? undefined }).unwrap();
      onSent();
      onClose();
    } catch (e) {
      const { status, data: said } = e as { status?: unknown; data?: { price_usd?: unknown; minutes?: unknown } };
      const known = status !== 400 ? null : said?.price_usd ? "aiSpeaking.packPriceChanged" : said?.minutes ? "aiSpeaking.packGone" : null;
      setError(known ? t(known) : apiErrorMessage(e, t("aiSpeaking.failed")));
      if (status === 400) void refetch();   // the pack is gone or its price changed: show today's list
    }
  }

  return (
    <Dialog title={t("aiSpeaking.requestMore")} onClose={onClose}
      footer={(
        <>
          <Btn onClick={onClose}>{t("aiSpeaking.cancel")}</Btn>
          <WriteAction><Btn tone="primary" disabled={!pack || sending} onClick={submit}>{t("aiSpeaking.sendRequest")}</Btn></WriteAction>
        </>
      )}>
      <div className="-mt-3 flex flex-col gap-4" data-request-dialog>
        <p className="m-0 text-[13px] text-ui-ink-muted">{t("aiSpeaking.packLead")}</p>
        <Alert message={error} />
        {isLoading ? <p className="m-0 text-[13px] text-ui-ink-muted">{t("aiSpeaking.loading")}</p> : (
          <div role="radiogroup" aria-label={t("aiSpeaking.packs")} className="grid gap-3 sm:grid-cols-2">
            {packs.map((p) => {
              const on = pack && packKey(p) === packKey(pack);
              const price = priceText(p);
              return (
                <label key={packKey(p)} data-pack={p.minutes}
                  className={cn("flex cursor-pointer items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-3.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ui-primary-ink",
                    on ? "border-ui-primary-ink bg-ui-tint-primary" : "border-ui-line bg-ui-card hover:bg-ui-sunken")}>
                  <input type="radio" name="pack" value={packKey(p)} checked={!!on} onChange={() => setPicked(packKey(p))} className="sr-only" />
                  <span aria-hidden="true" className={cn("grid size-5 shrink-0 place-items-center rounded-full border-[1.5px]", on ? "border-ui-primary-ink" : "border-ui-line-strong")}>
                    {on && <span className="size-[9px] rounded-full bg-ui-primary-ink" />}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <bdi dir="ltr" className="font-ui-display text-xl font-bold tabular-nums text-ui-ink">{fmt(p.minutes)}</bdi>
                    <span className="text-xs text-ui-ink-muted">{t("aiSpeaking.minutes")}</span>
                  </span>
                  {price && (
                    <>
                      <span aria-hidden="true" className="h-9 w-px bg-ui-line" />
                      <span className="flex min-w-[56px] flex-col items-end text-end">
                        <bdi dir="ltr" className="font-ui-display text-xl font-bold tabular-nums text-ui-ink">{price.big}</bdi>
                        <span className="text-xs text-ui-ink-muted">{price.sub}</span>
                      </span>
                    </>
                  )}
                </label>
              );
            })}
          </div>
        )}
        {pack && (
          <p className="m-0 text-[13px] text-ui-ink-muted" data-selected>
            {t("aiSpeaking.packsNote")} <b className="font-semibold text-ui-ink">{priceText(pack) ? t("aiSpeaking.packSelected", { minutes: fmt(pack.minutes), price: priceText(pack)!.whole }) : t("aiSpeaking.packSelectedNoPrice", { minutes: fmt(pack.minutes) })}</b>
          </p>
        )}
        <Field label={t("aiSpeaking.noteLabel")}>
          <Textarea rows={3} dir="auto" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="min-h-[70px]" />
        </Field>
        <div className="flex items-start gap-2.5 rounded-xl bg-ui-sunken px-3.5 py-3 text-[13px] leading-relaxed text-ui-ink-soft">
          <Info size={15} aria-hidden="true" className="mt-1 shrink-0" />
          <span>{t("aiSpeaking.approvalNote")}</span>
        </div>
      </div>
    </Dialog>
  );
}
