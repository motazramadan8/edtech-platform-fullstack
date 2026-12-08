/** One meaning per order count (owner's demo feedback: KPI 4, tab 2, badge 4 disagreed). The server defines two sets
 *  once (backend payments/queries.py): proofs to review (what staff must act on) and orders awaiting activation (every
 *  unpaid order). The Orders badge shows the first, the same number as the "Proofs to review" tab; the KPI and the
 *  "To activate" tab show the second. Made-up fixture data only. */
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffUiContext } from "@/lib/uiVersion";
import { StaffSideNav } from "@/components/layout/v2/StaffSideNav";
import { OrdersPage } from "./OrdersPage";

vi.setConfig({ testTimeout: 30_000 });

type Fixture = { status: "PENDING" | "PAID" | "CANCELLED"; proof: "NONE" | "SUBMITTED" | "REJECTED" | "ACCEPTED" };
// the mixed fixture of the backend test (payments/tests_order_counts.py)
const ORDERS: Fixture[] = [
  ...Array(2).fill({ status: "PENDING", proof: "NONE" }),
  ...Array(3).fill({ status: "PENDING", proof: "SUBMITTED" }),
  { status: "PENDING", proof: "REJECTED" },
  ...Array(4).fill({ status: "PAID", proof: "ACCEPTED" }),
  { status: "CANCELLED", proof: "SUBMITTED" },
];
// the server's two definitions, as the endpoints return them
const toReview = ORDERS.filter((o) => o.status === "PENDING" && o.proof === "SUBMITTED").length;   // 3
const awaiting = ORDERS.filter((o) => o.status === "PENDING").length;                               // 6
const by = (s: Fixture["status"]) => ORDERS.filter((o) => o.status === s).length;

const h = vi.hoisted(() => ({ overview: undefined as unknown, summary: undefined as unknown }));
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: { flags: {} } }) }));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: ["online_sales"], isLoading: false }) }));
vi.mock("@/services/authApi", async (orig) => ({
  ...(await orig()),
  useGetStaffMeQuery: () => ({ data: { id: 1, full_name: "Fixture Staff", roles: [], permissions: [], is_superuser: true }, isLoading: false }),
}));
vi.mock("@/services/reportsApi", async (orig) => ({ ...(await orig()), useGetOverviewQuery: () => ({ data: h.overview }) }));
vi.mock("@/services/ordersApi", async (orig) => ({
  ...(await orig()),
  useGetOrdersSummaryQuery: () => ({ data: h.summary }),
  useGetOrdersQuery: () => ({ data: { count: 0, next: null, previous: null, page: 1, results: [] }, isLoading: false }),
  useApproveOrderMutation: () => [vi.fn(), { isLoading: false }],
  useCancelOrderMutation: () => [vi.fn(), { isLoading: false }],
  useRejectProofMutation: () => [vi.fn(), { isLoading: false }],
}));
vi.mock("@/lib/confirm", () => ({ useConfirm: () => vi.fn() }));
vi.mock("@/lib/session", () => ({ endSession: vi.fn() }));

const store = () => configureStore({ reducer: { auth: () => ({ user: { phone_number: "01000000000" }, refreshToken: "r", token: "t" }) } });

afterEach(cleanup);

describe("orders: the badge counts what its tab lists", () => {
  it("badge == 'Proofs to review' tab; KPI == 'To activate' tab; both labelled", () => {
    h.overview = { attention: { pending_orders: { count: awaiting, amount: 600, oldest: null, with_proof: toReview } }, today: {}, feed: [] };
    h.summary = { total: ORDERS.length, by_status: { PENDING: awaiting, PAID: by("PAID"), CANCELLED: by("CANCELLED") }, revenue: 400,
      proofs_to_review: toReview };
    render(
      <Provider store={store()}>
        <StaffUiContext.Provider value={{ version: "v2", theme: "light", toggleTheme: () => {} }}>
          <MemoryRouter initialEntries={["/orders"]}><StaffSideNav /><OrdersPage /></MemoryRouter>
        </StaffUiContext.Provider>
      </Provider>,
    );
    const badge = screen.getByRole("navigation").querySelector('[data-badge="/orders"]') as HTMLElement;
    const reviewTab = screen.getByRole("tab", { name: /^Proofs to review/ });
    expect(badge).toHaveTextContent(String(toReview));
    expect(reviewTab.textContent).toBe(`Proofs to review${badge.textContent}`);
    expect(badge).toHaveAccessibleName(`${toReview} proofs to review`);
    expect(Number(badge.textContent)).not.toBe(awaiting);   // the old badge counted every unpaid order

    const kpi = screen.getByText("Orders to activate").parentElement as HTMLElement;
    expect(within(kpi).getByText(String(awaiting))).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^To activate/ }).textContent).toBe(`To activate${awaiting}`);
  });
});
