/**
 * The paused banner (design P2 §3.3): hidden when not paused; the read-only text and "contact the vendor's support";
 * the WhatsApp button only for an allow-listed link, in a new tab with rel="noopener noreferrer"; a write the server
 * refused with service_suspended highlights it. The real store (store/index.ts, its listener) and the real base
 * query; only fetch is replaced.
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { baseApi } from "@/services/baseApi";
import { PLATFORM_VENDOR, safeSupportLink, useReadOnly } from "@/lib/suspension";
import { store } from "@/store";
import { SuspendedBanner } from "./SuspendedBanner";

const LINK = "https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv";
let state: Record<string, unknown> = { state: "valid", days_left: 20, suspended: false, support_whatsapp_url: null };
const calls: string[] = [];
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const req = input instanceof Request ? input : new Request(input, init);
  const path = new URL(req.url).pathname;
  calls.push(`${req.method} ${path}`);
  if (path === "/api/dashboard/features-state/") return json(200, state);
  if (req.method === "POST") return json(403, { detail: "المنصة متوقفة مؤقتًا", code: "service_suspended" });
  return json(200, {});
}

const probeApi = baseApi.injectEndpoints({
  endpoints: (b) => ({ bannerProbe: b.mutation<unknown, void>({ query: () => ({ url: "dashboard/courses/", method: "POST", body: {} }) }) }),
});

function ReadOnlyProbe() {
  return <p>read-only:{String(useReadOnly())}</p>;
}

function mount(look: "v1" | "v2" = "v2") {
  return render(<Provider store={store}><SuspendedBanner look={look} /><ReadOnlyProbe /></Provider>);
}

beforeEach(async () => {
  calls.length = 0;
  state = { state: "valid", days_left: 20, suspended: false, support_whatsapp_url: null };
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  store.dispatch(baseApi.util.resetApiState());
  await i18n.changeLanguage("ar");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SuspendedBanner", () => {
  it("is hidden when the service is not paused", async () => {
    const { container } = mount();
    await waitFor(() => expect(calls).toContain("GET /api/dashboard/features-state/"));
    expect(screen.getByText("read-only:false")).toBeInTheDocument();
    expect(container.querySelector("[data-suspended-banner]")).toBeNull();
  });

  it.each(["v1", "v2"] as const)("%s: paused with a link: read-only text, the vendor's support, the WhatsApp button", async (look) => {
    state = { ...state, suspended: true, support_whatsapp_url: LINK };
    mount(look);
    const banner = await screen.findByRole("region", { name: "المنصة متوقفة مؤقتًا" });
    expect(banner).toHaveTextContent("يمكنك عرض البيانات فقط، ولا يمكن تعديلها.");
    expect(banner).toHaveTextContent(`للاستفسار تواصل مع دعم ${PLATFORM_VENDOR.ar}.`);
    const link = screen.getByRole("link", { name: new RegExp(`واتساب دعم ${PLATFORM_VENDOR.ar}`) });
    expect(link).toHaveAttribute("href", LINK);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("read-only:true")).toBeInTheDocument();
  });

  it("paused without a link: text only", async () => {
    state = { ...state, suspended: true, support_whatsapp_url: null };
    mount();
    const banner = await screen.findByRole("region", { name: "المنصة متوقفة مؤقتًا" });
    expect(banner).toHaveAttribute("data-link", "no");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each([
    ["http", "http://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv"],
    ["another host", "https://chat.whatsapp.com.example.org/AbCdEfGhIjKlMnOpQrStUv"],
    ["a query", `${LINK}?x=1`],
    ["a fragment", `${LINK}#x`],
    ["a script", "javascript:alert(1)"],
  ])("an invalid link (%s) is never a button", async (_why, url) => {
    state = { ...state, suspended: true, support_whatsapp_url: url };
    mount();
    await screen.findByRole("region", { name: "المنصة متوقفة مؤقتًا" });
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("English: the vendor's name in Latin letters", async () => {
    await i18n.changeLanguage("en");
    state = { ...state, suspended: true, support_whatsapp_url: LINK };
    mount("v1");
    const banner = await screen.findByRole("region", { name: "Platform paused" });
    expect(banner).toHaveTextContent(`Contact ${PLATFORM_VENDOR.en} Support.`);
    expect(screen.getByRole("link", { name: new RegExp(`${PLATFORM_VENDOR.en} Support on WhatsApp`) })).toBeInTheDocument();
  });

  it("a write refused with service_suspended highlights the banner and re-reads the state", async () => {
    state = { ...state, suspended: true };
    const { container } = mount();
    await screen.findByRole("region", { name: "المنصة متوقفة مؤقتًا" });
    const reads = calls.filter((c) => c === "GET /api/dashboard/features-state/").length;
    await act(async () => { await store.dispatch(probeApi.endpoints.bannerProbe.initiate()); });
    await waitFor(() => expect(container.querySelector("[data-suspended-banner][data-highlight]")).not.toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent("لم يُحفظ التغيير: المنصة متوقفة مؤقتًا.");
    expect(calls.filter((c) => c === "GET /api/dashboard/features-state/").length).toBeGreaterThan(reads);
  });

  it("a refused write shows the banner at once when the last read said not paused", async () => {
    const { container } = mount();
    await waitFor(() => expect(calls).toContain("GET /api/dashboard/features-state/"));
    expect(container.querySelector("[data-suspended-banner]")).toBeNull();
    state = { ...state, suspended: true };
    await act(async () => { await store.dispatch(probeApi.endpoints.bannerProbe.initiate()); });
    expect(await screen.findByRole("region", { name: "المنصة متوقفة مؤقتًا" })).toBeInTheDocument();
  });
});

describe("safeSupportLink", () => {
  it("the server's allow-list: https://chat.whatsapp.com/ and a 20-24 character code, at most 64 characters", () => {
    expect(safeSupportLink(LINK)).toBe(LINK);
    expect(safeSupportLink("https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt")).not.toBeNull(); // 20
    expect(safeSupportLink("https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrS")).toBeNull(); // 19
    expect(safeSupportLink("https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUvWxY")).toBeNull(); // 25
    expect(safeSupportLink("https://user@chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv")).toBeNull();
    expect(safeSupportLink("https://chat.whatsapp.com:443/AbCdEfGhIjKlMnOpQrStUv")).toBeNull();
    expect(safeSupportLink(`${LINK}/`)).toBeNull();
    expect(safeSupportLink(null)).toBeNull();
    expect(safeSupportLink(undefined)).toBeNull();
    expect(safeSupportLink(42)).toBeNull();
  });
});
