import { cleanup, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "@/i18n";
import { store } from "@/store";
import { Sidebar } from "./Sidebar";

// the server's answer for GET /api/client-config/
const config = vi.hoisted(() => ({ data: { powered_by_khatwa: true } as Record<string, unknown> }));
vi.mock("@/services/configApi", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/services/configApi")>(),
  useClientConfigQuery: () => ({ data: config.data, isError: false }),
}));

const foot = () => {
  render(<Provider store={store}><MemoryRouter><Sidebar /></MemoryRouter></Provider>);
  return screen.getByText(t("sidebar.signOut")).closest("button")!;
};

afterEach(cleanup);

describe("the legacy staff sidebar's foot", () => {
  it("shows the Khatwa signature under Sign out", () => {
    config.data = { powered_by_khatwa: true };
    expect(foot().nextElementSibling?.matches("[data-khatwa-supported]")).toBe(true);
  });

  it("keeps nothing of it when the client hides it: Sign out is the last element", () => {
    config.data = { powered_by_khatwa: false };
    expect(foot().nextElementSibling).toBeNull();
  });
});
