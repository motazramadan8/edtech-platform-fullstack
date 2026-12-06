import { useContext, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";
import { hasPerm } from "@/lib/access";
import { authApi } from "@/services/authApi";

const selectMe = authApi.endpoints.getStaffMe.select();
const noSubscribe = () => () => {};

/**
 * May the signed-in staff member change bank questions (`courses.change_question`, the question bank's own rule)?
 * Read from the staff profile the app shell already loaded, without a request of its own; without a store (or
 * before the profile is there) the answer is no, and the panel stays read-only. A UI hint only: the bank's update
 * endpoint enforces its own permission and ownership rules.
 */
export function useCanEditBankQuestion(): boolean {
  const store = useContext(ReactReduxContext)?.store;
  return useSyncExternalStore(
    store ? store.subscribe : noSubscribe,
    () => (store ? hasPerm(selectMe(store.getState() as Parameters<typeof selectMe>[0]).data, "courses.change_question") : false),
  );
}
