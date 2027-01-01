/** Approve or cancel an order and keep the server's refusal to show it (another staff member cancelled it, the course
 *  closed, the student's account was deleted since the page was opened). Shared by both orders screens. */
import { useState } from "react";
import { t } from "@/i18n";
import { apiErrorMessage } from "@/services/academicApi";
import { useApproveOrderMutation, useCancelOrderMutation } from "@/services/ordersApi";

export function useOrderDecision(id: number) {
  const [approveOrder, { isLoading: approving }] = useApproveOrderMutation();
  const [cancelOrder, { isLoading: cancelling }] = useCancelOrderMutation();
  const [error, setError] = useState<string | null>(null);

  async function run(send: typeof approveOrder | typeof cancelOrder) {
    setError(null);
    const answer = await send(id);
    const refused = answer?.error as { data?: { code?: string } } | undefined;
    if (refused) setError(refused.data?.code === "account_erased" ? t("ordersV2.accountErased") : apiErrorMessage(refused, t("studentActions.failed")));
  }
  return { approve: () => run(approveOrder), cancel: () => run(cancelOrder), approving, cancelling, error };
}
