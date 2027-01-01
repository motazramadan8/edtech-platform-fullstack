/* Sign-in under staff_ui_v2: which page is drawn (and nothing while the config is on its way), and the same requests,
   errors and result in both pages. The API is a stubbed fetch; made-up data only. */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n, { t } from "@/i18n";
import { BRAND } from "@client/brand";
import { StaffUiVersionProvider } from "@/components/StaffUiVersionProvider";
import { LOGIN_NOTICE_KEY } from "@/lib/access";
import { LAST_VERSION_KEY, THEME_KEY } from "@/lib/uiVersion";
import { baseApi } from "@/services/baseApi";
import { logout } from "@/services/authSlice";
import { store } from "@/store";
import { LoginPage } from "../LoginPage";

type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });
const TOKENS = { access: "made-up-access", refresh: "made-up-refresh" };

let answers: Record<string, Answer | Promise<Answer>>;
let calls: { method: string; path: string; body: string; auth: string | null }[];

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  calls = [];
  answers = {
    "auth/login/": ok(TOKENS),
    "auth/me/": ok({ id: 1, phone_number: "01000000001", is_staff: true, is_superuser: false }),
    "dashboard/staff/me/": ok({ id: 1 }),
    "auth/logout/": ok({}),
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const path = new URL(req.url).pathname.replace("/api/", "");
    if (path !== "client-config/") calls.push({ method: req.method, path, body: await req.text(), auth: req.headers.get("Authorization") });
    const { status, body } = await answers[path];
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(async () => {
  cleanup();
  store.dispatch(logout());
  store.dispatch(baseApi.util.resetApiState());
  vi.unstubAllGlobals();
  await i18n.changeLanguage("en");
});

const config = (v2: boolean) => ok({ flags: { staff_ui_v2: v2 } });
function open() {
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<StaffUiVersionProvider><LoginPage /></StaffUiVersionProvider>} />
          <Route path="/" element={<p>signed in</p>} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}
const isV2 = () => document.querySelector(".staff-v2 form") !== null;
const phoneField = () => document.querySelector("input[type=tel]") as HTMLInputElement;
const passwordField = () => document.querySelector("input[type=password]") as HTMLInputElement;

async function signIn(v2: boolean, phone = "+20 100 000 0001") {
  answers["client-config/"] = config(v2);
  open();
  await waitFor(() => expect(phoneField()).not.toBeNull());
  expect(isV2()).toBe(v2);
  fireEvent.change(phoneField(), { target: { value: phone } });
  fireEvent.change(passwordField(), { target: { value: "made-up" } });
  fireEvent.submit(document.querySelector("form")!);
}

describe("sign-in: the staff_ui_v2 switch", () => {
  it.each([["v1", false], ["v2", true]] as const)("last time %s: neither page until the config answers, then the right one", async (last, v2) => {
    localStorage.setItem(LAST_VERSION_KEY, last);
    let answer!: (a: Answer) => void;
    answers["client-config/"] = new Promise((r) => { answer = r; });
    open();
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(document.querySelector("form")).toBeNull();
    expect(document.querySelector(".staff-v2") !== null).toBe(v2); // the waiting surface follows the last screens
    answer(config(v2));
    await waitFor(() => expect(document.querySelector("form")).not.toBeNull());
    expect(isV2()).toBe(v2);
  });

  it("a failed config draws the current page", async () => {
    answers["client-config/"] = { status: 500, body: {} };
    open();
    await waitFor(() => expect(document.querySelector("form")).not.toBeNull());
    expect(isV2()).toBe(false);
  });

  it("the flag changing while signing in does not swap the page under the typed password", async () => {
    answers["auth/me/"] = ok({ id: 1, is_staff: false, is_superuser: false });
    answers["client-config/"] = config(true);
    open();
    await waitFor(() => expect(isV2()).toBe(true));
    fireEvent.change(phoneField(), { target: { value: "01000000001" } });
    fireEvent.change(passwordField(), { target: { value: "made-up" } });
    answers["client-config/"] = config(false); // signing in resets the API cache: the config is fetched again
    fireEvent.submit(document.querySelector("form")!);
    await screen.findByText(t("login.accessDeniedStaffAccountsOnly"));
    await new Promise((r) => setTimeout(r, 30));
    expect(isV2()).toBe(true);
    expect(passwordField().value).toBe("made-up");
  });
});

describe("sign-in: the same requests and errors in both pages", () => {
  const LOGIN = { method: "POST", path: "auth/login/", body: JSON.stringify({ phone_number: "01000000001", password: "made-up" }), auth: null };
  const bearer = `Bearer ${TOKENS.access}`;
  const ME = { method: "GET", path: "auth/me/", body: "", auth: bearer };
  const STAFF_ME = { method: "GET", path: "dashboard/staff/me/", body: "", auth: bearer };
  const REVOKE = { method: "POST", path: "auth/logout/", body: JSON.stringify({ refresh: TOKENS.refresh }), auth: null };
  const not = (status: number, body: unknown = {}): Answer => ({ status, body });

  const CASES: { name: string; set: Record<string, Answer>; text: () => string; calls: unknown[] }[] = [
    { name: "wrong password", set: { "auth/login/": not(400) }, text: () => t("login.invalidCredentialsPleaseTryAgain"), calls: [LOGIN] },
    { name: "refused with a reason", set: { "auth/login/": not(403, { detail: "Made-up reason" }) }, text: () => "Made-up reason", calls: [LOGIN] },
    { name: "no role", set: { "auth/login/": not(403, { code: "no_role", detail: "x" }) }, text: () => i18n.t("access.noRole", { lng: "en" }), calls: [LOGIN] },
    { name: "locked out", set: { "auth/login/": not(429, { retry_after: 125 }) }, text: () => t("login.lockedTitle"), calls: [LOGIN] },
    { name: "not staff", set: { "auth/me/": ok({ is_staff: false }) }, text: () => t("login.accessDeniedStaffAccountsOnly"), calls: [LOGIN, ME, REVOKE] },
    { name: "profile not loaded", set: { "dashboard/staff/me/": not(500) }, text: () => i18n.t("login.accountNotLoaded", { lng: "en" }), calls: [LOGIN, ME, STAFF_ME, REVOKE] },
  ];
  describe.each([["v1", false], ["v2", true]] as const)("%s", (_, v2) => {
    it.each(CASES)("$name", async ({ set, text, calls: expected }) => {
      Object.assign(answers, set);
      await signIn(v2);
      await screen.findByText(text());
      expect(calls).toEqual(expected);
      expect(screen.queryByText("signed in")).toBeNull();
      expect(store.getState().auth.accessToken).toBeNull();
    });

    it("a staff member is signed in and led to the home page", async () => {
      await signIn(v2);
      await screen.findByText("signed in");
      expect(calls).toEqual([LOGIN, ME, STAFF_ME]);
      expect(store.getState().auth.accessToken).toBe(TOKENS.access);
      expect(store.getState().auth.user?.phone_number).toBe("01000000001");
    });

    it("locked: the countdown, a button that waits, and no second request", async () => {
      answers["auth/login/"] = not(429, { retry_after: 125 });
      await signIn(v2);
      expect(await screen.findByRole("timer")).toHaveTextContent(/2:0[45]/);
      expect(screen.getByRole("button", { name: t("login.signIn") })).toBeDisabled();
      fireEvent.submit(document.querySelector("form")!);
      expect(calls).toHaveLength(1);
    });

    it("shows the notice left by a forced sign-out, once", async () => {
      sessionStorage.setItem(LOGIN_NOTICE_KEY, "Made-up notice");
      answers["client-config/"] = config(v2);
      open();
      await screen.findByText("Made-up notice");
      expect(sessionStorage.getItem(LOGIN_NOTICE_KEY)).toBeNull();
    });
  });
});

describe("sign-in v2: the page", () => {
  it.each(["en", "ar"] as const)("%s: labelled fields, named buttons, the client's mark and name", async (lang) => {
    await i18n.changeLanguage(lang);
    answers["client-config/"] = config(true);
    open();
    expect(await screen.findByRole("heading", { level: 1, name: t("login.staffSignIn") })).toBeInTheDocument();
    expect(screen.getByLabelText(t("login.phoneNumber"))).toBe(phoneField());
    expect(screen.getByLabelText(t("login.password"))).toBe(passwordField());
    expect(screen.getByRole("button", { name: t("login.signIn") })).toHaveAttribute("type", "submit");
    expect(screen.getByRole("button", { name: t("common.switchLanguage") })).toHaveTextContent(lang === "ar" ? "English" : "العربية");
    expect(screen.getAllByText(`${BRAND.name.primary} ${BRAND.name.accent}`).length).toBeGreaterThan(0);
    for (const mark of document.querySelectorAll("img")) expect(mark).toHaveAttribute("src", "/test-iconmark.svg");

    fireEvent.click(screen.getByRole("button", { name: t("staffV2.showPassword") }));
    expect(screen.getByLabelText(t("login.password"))).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: t("staffV2.hidePassword") })).toBeInTheDocument();
  });

  it("Arabic: a profile that does not load is said in Arabic, as an alert", async () => {
    await i18n.changeLanguage("ar");
    answers["dashboard/staff/me/"] = { status: 500, body: {} };
    await signIn(true);
    expect(await screen.findByRole("alert")).toHaveTextContent(i18n.t("login.accountNotLoaded", { lng: "ar" }));
  });

  it("light by default, the staff member's dark choice kept", async () => {
    answers["client-config/"] = config(true);
    open();
    const toggle = await screen.findByRole("button", { name: t("staffShell.darkMode") });
    const surface = document.querySelector(".staff-v2")!;
    expect(surface).toHaveAttribute("data-staff-theme", "light");
    fireEvent.click(toggle);
    expect(surface).toHaveAttribute("data-staff-theme", "dark");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
  });
});
