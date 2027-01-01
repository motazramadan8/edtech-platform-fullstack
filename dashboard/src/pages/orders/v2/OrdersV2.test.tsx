import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffMe } from "@/lib/access";
import { t } from "@/i18n";
import { StaffUiContext, type UiVersion } from "@/lib/uiVersion";
import type { Order } from "@/types";

/* The redesigned staff orders screen (staff_ui_v2): the same summary and list calls, filters and review-queue
   default; approve / cancel / reject proof only with payments.change_order and in the same order states, through
   the same requests. Made-up fixture data only. */
const h = vi.hoisted(() => ({
  me: undefined as unknown,
  summary: undefined as unknown,
  orders: [] as unknown[],
  total: undefined as number | undefined,
  listCalls: [] as unknown[],
  approve: vi.fn(),
  cancel: vi.fn(),
  reject: vi.fn(),
  confirm: vi.fn<(options: unknown) => Promise<boolean>>(async () => true),
}));
// the paused banner reads the store and features-state; this shell is drawn without a store: not paused here
vi.mock("@/components/SuspendedBanner", () => ({ SuspendedBanner: () => null, ReadOnlyScope: ({ children }: { children: unknown }) => children }));
vi.mock("@/lib/confirm", () => ({ useConfirm: () => h.confirm }));
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/ordersApi", async (orig) => ({
  ...(await orig()),
  useGetOrdersSummaryQuery: () => ({ data: h.summary }),
  useGetOrdersQuery: (arg: unknown) => {
    h.listCalls.push(arg);
    return { data: { count: h.total ?? h.orders.length, next: null, previous: null, page: (arg as { page: number }).page, results: h.orders }, isLoading: false };
  },
  useApproveOrderMutation: () => [h.approve, { isLoading: false }],
  useCancelOrderMutation: () => [h.cancel, { isLoading: false }],
  useRejectProofMutation: () => [(a: unknown) => ({ unwrap: () => { h.reject(a); return Promise.resolve(); } }), { isLoading: false }],
}));
vi.mock("@/components/layout/TopBar", () => ({ TopBar: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/components/layout/v2/StaffSideNav", () => ({ StaffSideNav: () => <nav data-testid="staff-side-nav" /> }));

import { OrdersPage } from "../OrdersPage";
import { currentSearch, LocationProbe, nextPage, pager } from "@/test/pager";
import { StaffShell } from "@/components/layout/v2/StaffShell";
import { Z, zIndexOf, type Layer } from "@/lib/layers";

const order = (id: number, extra: Partial<Order> = {}): Order => ({
  id, reference: `FIX-${id}`, user: 100 + id, user_phone: "01000000000", user_name: `Fixture Buyer ${id}`,
  status: "PENDING", status_display: "Pending", payment_method: "INSTAPAY", payment_method_display: "InstaPay",
  total_amount: "300.00", created_at: "2026-01-15T09:00:00Z", paid_at: null,
  items: [{ id: id * 10, course: 3, title: "Fixture course", price: "300.00" }] as Order["items"],
  proof_status: "SUBMITTED", proof_url: "/media/fixture-proof.png", proof_is_pdf: false, proof_uploaded_at: "2026-01-15T10:00:00Z",
  payment_reference: "TX-1", proof_note: "", proof_rejection_reason: "", reviewed_by_name: null, reviewed_at: null, ...extra,
});

const me = (permissions: string[]): StaffMe => ({ id: 1, full_name: "Fixture Staff", is_superuser: false, can_manage_staff: false, roles: ["Sales"], permissions });
const SUMMARY = { total: 9, by_status: { PENDING: 4, PAID: 3, CANCELLED: 2 }, revenue: 900, proofs_to_review: 2 };

afterEach(() => { cleanup(); h.listCalls = []; h.total = undefined; h.approve.mockReset(); h.cancel.mockReset(); h.reject.mockReset(); h.confirm.mockReset(); h.confirm.mockImplementation(async () => true); });

function renderOrders({ version = "v2", permissions = ["payments.view_order", "payments.change_order"], orders = [order(1), order(2, { status: "PAID", status_display: "Paid", proof_status: "ACCEPTED" })], summary = SUMMARY, url = "/" }:
  { version?: UiVersion; permissions?: string[]; orders?: Order[]; summary?: unknown; url?: string } = {}) {
  h.me = me(permissions);
  h.orders = orders;
  h.summary = summary;
  return render(
    <StaffUiContext.Provider value={{ version, theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter initialEntries={[url]}><OrdersPage /><LocationProbe /></MemoryRouter>
    </StaffUiContext.Provider>,
  );
}

const open = (ref: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`#${ref}$`) }));
const inspector = () => document.querySelector("[data-inspector]") as HTMLElement;

describe("orders: the staff_ui_v2 switch", () => {
  it("v1 draws the current page, v2 the redesigned one, with the same first list call", () => {
    const v1 = renderOrders({ version: "v1" });
    expect(v1.container.querySelector(".staff-v2")).toBeNull();
    const first = h.listCalls[0];
    cleanup(); h.listCalls = [];
    const v2 = renderOrders();
    expect(v2.container.querySelector(".staff-v2 [data-screen='orders-v2']")).not.toBeNull();
    expect(h.listCalls[0]).toEqual(first);
    // proofs are waiting, so both open on the review queue
    expect(h.listCalls[0]).toEqual({ queue: "to_review", page: 1 });
  });

  it("loading: neither screen and no list call", () => {
    const { container } = renderOrders({ version: "loading" });
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(h.listCalls).toHaveLength(0);
  });
});

describe("orders v2", () => {
  it("filter tabs carry the summary counts and drive the same list call", () => {
    renderOrders();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((x) => x.textContent)).toEqual(["Proofs to review2", "All9", "To activate4", "Approved3", "Cancelled2"]);
    fireEvent.click(screen.getByRole("tab", { name: /^All/ }));
    expect(h.listCalls.at(-1)).toEqual({ status: undefined, page: 1 });
    fireEvent.click(screen.getByRole("tab", { name: /^Cancelled/ }));
    expect(h.listCalls.at(-1)).toEqual({ status: "CANCELLED", page: 1 });
  });

  it("with nothing to review it opens on All", () => {
    renderOrders({ summary: { ...SUMMARY, proofs_to_review: 0 } });
    expect(h.listCalls[0]).toEqual({ status: undefined, page: 1 });
  });

  it("a pending order: approve, cancel and reject proof with payments.change_order, through the same requests", async () => {
    renderOrders();
    open("FIX-1");
    const panel = inspector();
    fireEvent.click(within(panel).getByRole("button", { name: /Approve & grant license/ }));
    expect(h.approve).toHaveBeenCalledWith(1);
    expect(h.confirm).not.toHaveBeenCalled(); // approving does not ask
    fireEvent.click(within(panel).getByRole("button", { name: /^Cancel$/ }));
    await vi.waitFor(() => expect(h.cancel).toHaveBeenCalledWith(1));
    expect(h.confirm).toHaveBeenCalledTimes(1);
    fireEvent.click(within(panel).getByRole("button", { name: /Reject proof/ }));
    const form = panel.querySelector("[data-reject-form]") as HTMLElement;
    const submit = within(form).getByRole("button", { name: /Reject proof/ });
    expect(submit).toBeDisabled();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "  Wrong amount  " } });
    fireEvent.click(submit);
    await vi.waitFor(() => expect(h.reject).toHaveBeenCalledWith({ id: 1, reason: "Wrong amount" }));
  });

  it("cancel asks first (owner decision §10): declining sends nothing, confirming sends the same request", async () => {
    renderOrders();
    open("FIX-1");
    h.confirm.mockImplementation(async () => false);
    fireEvent.click(within(inspector()).getByRole("button", { name: /^Cancel$/ }));
    await vi.waitFor(() => expect(h.confirm).toHaveBeenCalledTimes(1));
    expect(h.confirm.mock.calls[0][0]).toMatchObject({ title: "Cancel order #FIX-1?", tone: "danger" });
    expect(h.cancel).not.toHaveBeenCalled();
    h.confirm.mockImplementation(async () => true);
    fireEvent.click(within(inspector()).getByRole("button", { name: /^Cancel$/ }));
    await vi.waitFor(() => expect(h.cancel).toHaveBeenCalledWith(1));
    expect(h.approve).not.toHaveBeenCalled();
  });

  it("without payments.change_order: the proof is shown, no decision buttons", () => {
    renderOrders({ permissions: ["payments.view_order"] });
    open("FIX-1");
    const panel = inspector();
    expect(within(panel).getByRole("img", { name: "Payment proof" })).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: /Approve|Reject proof|^Cancel$/ })).toBeNull();
  });

  it("a paid order: no approve / cancel / reject", () => {
    renderOrders();
    open("FIX-2");
    expect(within(inspector()).queryByRole("button", { name: /Approve|Reject proof|^Cancel$/ })).toBeNull();
  });

  it("a cancelled order with no proof has no proof block", () => {
    renderOrders({ orders: [order(3, { status: "CANCELLED", status_display: "Cancelled", proof_status: "NONE", proof_url: null })] });
    open("FIX-3");
    expect(within(inspector()).queryByText("Payment proof")).toBeNull();
  });

  it("keyboard: opening moves focus into the panel, closing returns it to the order's button", async () => {
    renderOrders();
    open("FIX-1");
    expect(document.activeElement).toBe(inspector());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /#FIX-1$/ })));
  });

  it("an empty view says so inside the table", () => {
    renderOrders({ orders: [] });
    expect(screen.getByRole("table")).toHaveTextContent("No orders in this view");
  });
});

describe("orders v2: the payment-proof image (demo feedback A)", () => {
  it("image: the thumbnail shows the uploaded file, and the viewer opens it in a theme dialog", () => {
    renderOrders();
    open("FIX-1");
    const thumb = inspector().querySelector("[data-proof-thumb]") as HTMLElement;
    expect(thumb.querySelector("img")).toHaveAttribute("src", "/media/fixture-proof.png");
    expect(inspector().querySelector("[data-proof-missing]")).toBeNull();
    fireEvent.click(thumb);
    const dialog = screen.getByRole("dialog", { name: /Payment proof — #FIX-1/ });
    const full = dialog.querySelector("[data-proof-full]") as HTMLImageElement;
    expect(full).toHaveAttribute("src", "/media/fixture-proof.png");
    // the redesign dialog on the tokens, not the current navy Modal
    expect(dialog).toHaveClass("bg-ui-card");
    expect(full.getAttribute("style") ?? "").not.toMatch(/navy/);
  });

  it("no image: a file that does not load shows the clear 'no image' state, in the panel and in the viewer", () => {
    renderOrders();
    open("FIX-1");
    fireEvent.click(inspector().querySelector("[data-proof-thumb]") as HTMLElement);
    fireEvent.error(screen.getByRole("dialog").querySelector("[data-proof-full]") as HTMLElement);
    expect(within(screen.getByRole("dialog")).getByRole("img", { name: "No image to show" })).toBeInTheDocument();
    expect(inspector().querySelector("[data-proof-thumb]")).toBeNull();
    // (no shell in this test, so the dialog renders in place, inside the panel)
    const inPanel = [...inspector().querySelectorAll("[data-proof-missing]")].filter((el) => !el.closest('[role="dialog"]'));
    expect(inPanel).toHaveLength(1);
    expect(inPanel[0]).toHaveTextContent(/missing or could not be loaded/);
  });

  it("no image: a thumbnail whose file fails to load turns into the 'no image' state", () => {
    renderOrders();
    open("FIX-1");
    fireEvent.error(inspector().querySelector("[data-proof-thumb] img") as HTMLElement);
    expect(inspector().querySelector("[data-proof-thumb]")).toBeNull();
    expect(inspector().querySelector("[data-proof-missing]")).not.toBeNull();
  });

  it("no image: a proof marked sent with no file says so; an order with no proof shows nothing", () => {
    renderOrders({ orders: [order(1, { proof_url: null }), order(2, { proof_status: "NONE", proof_url: null, proof_uploaded_at: null })] });
    open("FIX-1");
    expect(within(inspector()).getByRole("img", { name: "No image to show" })).toBeInTheDocument();
    open("FIX-2");
    expect(inspector().querySelector("[data-proof-missing]")).toBeNull();
    expect(inspector().querySelector("[data-proof-thumb]")).toBeNull();
  });
});

it("orders v2: a new proof link (re-upload, refreshed signed URL) is tried again after a failed load", () => {
  h.me = me(["payments.view_order", "payments.change_order"]);
  h.summary = SUMMARY;
  h.orders = [order(1)];
  const tree = () => (
    <StaffUiContext.Provider value={{ version: "v2", theme: "light", toggleTheme: () => {} }}>
      <MemoryRouter><OrdersPage /></MemoryRouter>
    </StaffUiContext.Provider>
  );
  const { rerender } = render(tree());
  open("FIX-1");
  fireEvent.error(inspector().querySelector("[data-proof-thumb] img") as HTMLElement);
  expect(inspector().querySelector("[data-proof-missing]")).not.toBeNull();
  h.orders = [order(1, { proof_url: "/media/fixture-proof-2.png" })];
  rerender(tree());
  expect(inspector().querySelector("[data-proof-thumb] img")).toHaveAttribute("src", "/media/fixture-proof-2.png");
  expect(inspector().querySelector("[data-proof-missing]")).toBeNull();
});

describe("orders v2 in the v2 shell: the proof viewer over the page header and the sticky table head (demo case 10)", () => {
  it.each(["light", "dark"] as const)("%s: the backdrop is in the overlay layer, after <main> and the top bar, on a layer above both", (theme) => {
    h.me = me(["payments.view_order", "payments.change_order"]);
    h.summary = SUMMARY;
    h.orders = [order(1), order(2)];
    render(
      <StaffUiContext.Provider value={{ version: "v2", theme, toggleTheme: () => {} }}>
        <MemoryRouter><Routes><Route element={<StaffShell />}><Route index element={<OrdersPage />} /></Route></Routes></MemoryRouter>
      </StaffUiContext.Provider>,
    );
    // the composition of the demo: inspector open beside the table, the viewer opened from its thumbnail
    open("FIX-1");
    fireEvent.click(inspector().querySelector("[data-proof-thumb]") as HTMLElement);
    const dialog = screen.getByRole("dialog", { name: /Payment proof — #FIX-1/ });
    const backdrop = dialog.parentElement as HTMLElement;
    const layer = document.querySelector("[data-overlay-layer]") as HTMLElement;
    const main = document.querySelector("main") as HTMLElement;
    const topBar = main.querySelector("header") as HTMLElement;
    const th = main.querySelector("thead th") as HTMLElement;

    // drawn in the layer, not inside the sticky inspector or anywhere in the page
    expect(layer.contains(backdrop)).toBe(true);
    expect(main.contains(backdrop)).toBe(false);
    expect(backdrop.closest("[data-inspector]")).toBeNull();
    // the layer comes after the page (and its top bar) in the shell, inside the same .staff-v2 scope and theme
    expect(main.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(topBar.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(layer.closest(".staff-v2")).toHaveAttribute("data-staff-theme", theme);
    // z-index from the one scale: the backdrop above the page header and the sticky table head
    const layerOf = (el: HTMLElement) => (Object.keys(Z) as Layer[]).find((k) => el.classList.contains(Z[k]));
    expect(layerOf(topBar)).toBe("header");
    expect(layerOf(th)).toBe("tableHead");
    expect(layerOf(backdrop)).toBe("modal");
    expect(zIndexOf("modal")).toBeGreaterThan(zIndexOf("header"));
    expect(zIndexOf("modal")).toBeGreaterThan(zIndexOf("tableHead"));
  });
});

describe("orders v2: server pagination (demo feedback G)", () => {
  it("the pager asks for page 2 (kept in the URL); another filter tab goes back to page 1", () => {
    h.total = 45;
    renderOrders();
    expect(pager()).toHaveTextContent("Page 1 of 3");
    nextPage();
    expect(h.listCalls.at(-1)).toEqual({ queue: "to_review", page: 2 });
    expect(currentSearch().get("page")).toBe("2");
    fireEvent.click(screen.getByRole("tab", { name: /^All/ }));
    expect(h.listCalls.at(-1)).toEqual({ status: undefined, page: 1 });
    expect(currentSearch().get("page")).toBeNull();
  });

  it("a reload on ?page=2 stays on page 2 while the review-queue default settles", () => {
    h.total = 45;
    const view = renderOrders({ summary: null, url: "/?page=2" });
    expect(h.listCalls.at(-1)).toEqual({ status: undefined, page: 2 });
    h.summary = SUMMARY;
    view.rerender(
      <StaffUiContext.Provider value={{ version: "v2", theme: "light", toggleTheme: () => {} }}>
        <MemoryRouter initialEntries={["/?page=2"]}><OrdersPage /><LocationProbe /></MemoryRouter>
      </StaffUiContext.Provider>,
    );
    expect(h.listCalls.at(-1)).toEqual({ queue: "to_review", page: 2 });
  });
});

describe("orders: a deleted student account and a refused decision", () => {
  const erased = { user_erased: true, user_name: "حساب محذوف", user_phone: "erased-1234567890", proof_url: null };

  it.each(["v1", "v2"] as const)("%s: a waiting order of a deleted account can only be cancelled, and says why", (version) => {
    renderOrders({ version, orders: [order(1, erased)] });
    if (version === "v2") {
      open("FIX-1");
      expect(screen.getByText(t("ordersV2.proofErased"))).toBeTruthy();
    }
    expect(screen.getAllByText("Deleted account").length).toBeGreaterThan(0); // not the server's Arabic label
    expect(screen.queryByText("حساب محذوف")).toBeNull();
    expect(screen.getByText(t("ordersV2.accountErased"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("orders.approveGrantLicense") })).toBeNull();
    expect(screen.queryByRole("button", { name: t("orders.rejectProof") })).toBeNull();
    expect(screen.getByRole("button", { name: t("orders.cancel") })).toBeTruthy();
  });

  it.each(["v1", "v2"] as const)("%s: the server's refusal of an approval is shown", async (version) => {
    h.approve.mockResolvedValueOnce({ error: { status: 409, data: { detail: "x", code: "account_erased" } } });
    renderOrders({ version, orders: [order(1)] });
    if (version === "v2") open("FIX-1");
    fireEvent.click(screen.getByRole("button", { name: t("orders.approveGrantLicense") }));
    expect(await screen.findByText(t("ordersV2.accountErased"))).toBeTruthy();
    h.approve.mockResolvedValueOnce({ error: { status: 409, data: { detail: "cancelled meanwhile", code: "order_cancelled" } } });
    fireEvent.click(screen.getByRole("button", { name: t("orders.approveGrantLicense") }));
    expect(await screen.findByText("cancelled meanwhile")).toBeTruthy();
  });
});
