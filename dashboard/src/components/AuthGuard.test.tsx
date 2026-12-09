import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import authReducer from "@/services/authSlice";
import { AuthGuard } from "./AuthGuard";

function renderGuard() {
  const store = configureStore({ reducer: { auth: authReducer } });
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<AuthGuard><p>inside</p></AuthGuard>} />
          <Route path="/login" element={<p>login page</p>} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  return store;
}

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

describe("AuthGuard (SEC-6)", () => {
  it("today: no stored token → login, and no refresh call", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderGuard();
    expect(screen.getByText("login page")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cookie mode after a reload: restores the access token from the cookie, in memory only", async () => {
    localStorage.setItem("dashboard_auth", "cookie");
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ access: "a2", refresh_in_cookie: true }) }));
    vi.stubGlobal("fetch", fetchMock);
    const store = renderGuard();
    await waitFor(() => expect(screen.getByText("inside")).toBeInTheDocument());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/auth\/token\/refresh\/$/);
    expect(init.credentials).toBe("include");
    expect((init.headers as Record<string, string>)["X-Auth-App"]).toBe("staff");
    expect(store.getState().auth.accessToken).toBe("a2");
    expect(localStorage.getItem("dashboard_access")).toBeNull();
  });

  it("cookie mode with an expired session: login", async () => {
    localStorage.setItem("dashboard_auth", "cookie");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 401 })));
    renderGuard();
    await waitFor(() => expect(screen.getByText("login page")).toBeInTheDocument());
    expect(localStorage.getItem("dashboard_auth")).toBeNull();
  });
});
