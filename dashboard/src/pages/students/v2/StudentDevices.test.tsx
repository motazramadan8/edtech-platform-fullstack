/* Devices per student (feature `device_limit`): the card on the student's page and the settings tab. Made-up data only. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import type { StudentDevices as Devices } from "@/services/devicesApi";
import type { StaffMe } from "@/lib/access";
import { ConfirmContext } from "@/lib/confirm";

vi.setConfig({ testTimeout: 30_000 });

const h = vi.hoisted(() => {
  const done = () => vi.fn<(arg?: unknown) => { unwrap: () => Promise<unknown> }>(() => ({ unwrap: async () => ({}) }));
  return {
    features: ["device_limit"] as string[], devices: undefined as unknown, settings: undefined as unknown, me: undefined as unknown,
    asked: [] as string[], remove: done(), setLimit: done(), update: done(),
  };
});
vi.mock("@/services/authApi", async (orig) => ({ ...(await orig()), useGetStaffMeQuery: () => ({ data: h.me, isLoading: false }) }));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }));
vi.mock("@/services/configApi", () => ({ useClientConfigQuery: () => ({ data: { flags: {} } }) }));
vi.mock("@/services/settingsApi", async (orig) => (await import("@/test/apiStubs")).stubHooks(await orig(), {
  useGetLookupPageQuery: { count: 0, page: 1, results: [] },
}));
vi.mock("@/services/devicesApi", () => ({
  useGetStudentDevicesQuery: (id: number) => { h.asked.push(`student ${id}`); return { data: h.devices }; },
  useGetDeviceLimitSettingsQuery: () => { h.asked.push("settings"); return { data: h.settings }; },
  useRemoveStudentDeviceMutation: () => [h.remove, { isLoading: false }],
  useSetStudentDeviceLimitMutation: () => [h.setLimit, { isLoading: false }],
  useUpdateDeviceLimitSettingsMutation: () => [h.update, { isLoading: false }],
}));
vi.mock("@/lib/uiVersion", async (orig) => ({ ...(await orig<object>()), useStaffUiVersion: () => "v2" }));

import { StudentDevices } from "./StudentDevices";
import { SettingsPage } from "@/pages/settings/SettingsPage";

const data = (over: Partial<Devices> = {}): Devices => ({
  limit: null, academy_limit: 2, can_change: true, automatic_sign_outs_30d: 0,
  devices: [
    { id: 11, kind: "phone", first_seen: "2026-12-01T10:00:00Z", last_seen: "2026-12-30T10:00:00Z" },
    { id: 12, kind: "", first_seen: "2026-12-05T10:00:00Z", last_seen: "2026-12-20T10:00:00Z" },
  ],
  ...over,
});
const TABLES = ["nationality", "governorate", "educationsystem", "contacttimeslot", "englishlevel", "notecategory"];
const staff = (...verbs: string[]): StaffMe => ({
  id: 1, is_superuser: false, can_manage_staff: false, roles: ["Fixture"],
  permissions: verbs.flatMap((v) => TABLES.map((x) => `settings_app.${v}_${x}`)),
});
let confirmed = true;
const wrap = (node: React.ReactNode) => render(
  <ConfirmContext.Provider value={() => Promise.resolve(confirmed)}><MemoryRouter>{node}</MemoryRouter></ConfirmContext.Provider>,
);

beforeEach(async () => {
  await i18n.changeLanguage("en");
  Object.assign(h, { features: ["device_limit"], devices: data(), settings: { limit: null, over_limit: "REFUSE" }, me: staff("view", "change"), asked: [] });
  for (const m of [h.remove, h.setLimit, h.update]) m.mockClear();
  confirmed = true;
});
afterEach(cleanup);

describe("the devices card on the student's page", () => {
  it("is not there, and asks nothing, while the feature is off; nor for a viewer the server refuses", () => {
    h.features = [];
    expect(wrap(<StudentDevices userId={42} />).container).toBeEmptyDOMElement();
    expect(h.asked).toEqual([]);
    h.features = ["device_limit"];
    h.devices = undefined;
    expect(wrap(<StudentDevices userId={42} />).container).toBeEmptyDOMElement();
  });

  it("lists the kind and the two dates; Remove asks first", async () => {
    wrap(<StudentDevices userId={42} />);
    expect(h.asked).toContain("student 42");
    const row = screen.getByText("Phone").closest("tr") as HTMLElement;
    expect(within(row).getByText("1 Dec 2026")).toBeInTheDocument();
    expect(screen.getByText("Unknown device")).toBeInTheDocument();
    confirmed = false;
    fireEvent.click(within(row).getByRole("button", { name: "Remove" }));
    await Promise.resolve();
    expect(h.remove).not.toHaveBeenCalled();
    confirmed = true;
    fireEvent.click(within(row).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(h.remove).toHaveBeenCalledWith({ userId: 42, deviceId: 11 }));
  });

  it("the student's own number: saved, and back to the academy's", async () => {
    const { unmount } = wrap(<StudentDevices userId={42} />);
    const save = () => screen.getByRole("button", { name: "Save" });
    expect(screen.getByRole("option", { name: "Same as the academy (2 devices)" })).toBeInTheDocument();
    expect(save()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Devices for this student"), { target: { value: "4" } });
    fireEvent.click(save());
    await waitFor(() => expect(h.setLimit).toHaveBeenLastCalledWith({ userId: 42, limit: 4 }));
    unmount();
    h.devices = data({ limit: 4, academy_limit: null });
    wrap(<StudentDevices userId={42} />);
    expect(screen.getByRole("option", { name: "Same as the academy (No limit)" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Devices for this student"), { target: { value: "" } });
    fireEvent.click(save());
    await waitFor(() => expect(h.setLimit).toHaveBeenLastCalledWith({ userId: 42, limit: null }));
  });

  it("a viewer who may not change the student only reads; automatic sign-outs are counted", () => {
    h.devices = data({ can_change: false, automatic_sign_outs_30d: 3 });
    wrap(<StudentDevices userId={42} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByLabelText("Devices for this student")).toBeDisabled();
    expect(screen.getByText("3 automatic sign-outs in the last 30 days")).toBeInTheDocument();
  });
});

describe("Settings > Student devices", () => {
  const tab = () => screen.queryByRole("tab", { name: "Student devices" });

  it("the tab needs the feature and the view permission of every settings table", () => {
    h.features = [];
    wrap(<SettingsPage />);
    expect(screen.getAllByRole("tab").length).toBeGreaterThan(0);
    expect(tab()).toBeNull();
    cleanup();
    h.features = ["device_limit"];
    h.me = { ...staff(), permissions: ["settings_app.view_nationality"] };
    wrap(<SettingsPage />);
    expect(tab()).toBeNull();
    expect(h.asked).toEqual([]);
  });

  it("saves the number and what happens over it", async () => {
    wrap(<SettingsPage />);
    fireEvent.click(tab() as HTMLElement);
    const over = screen.getByLabelText(/When a student opens one device too many/);
    expect(over).toBeDisabled();   // no number, nothing to be over
    fireEvent.change(screen.getByLabelText(/Devices per student/), { target: { value: "2" } });
    fireEvent.change(over, { target: { value: "REPLACE" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith({ limit: 2, over_limit: "REPLACE" }));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("without the change permission it is read only", () => {
    h.me = staff("view");
    wrap(<SettingsPage />);
    fireEvent.click(tab() as HTMLElement);
    expect(screen.getByLabelText(/Devices per student/)).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("in Arabic", async () => {
    await i18n.changeLanguage("ar");
    wrap(<SettingsPage />);
    fireEvent.click(screen.getByRole("tab", { name: "أجهزة الطلاب" }));
    expect(screen.getByRole("option", { name: "رفض الجهاز الجديد" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "جهازين" })).toBeInTheDocument();
  });
});
