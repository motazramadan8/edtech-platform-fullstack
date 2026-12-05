import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudioRoute } from "./LazyLectureStudio";

/* PR #41 review NOTE 8: the studio UI exists only while lecture_studio is on (the route the router mounts). */
const h = vi.hoisted(() => ({ query: { data: undefined as unknown, isLoading: false } }));
vi.mock("@/services/featuresApi", () => ({ useFeaturesQuery: () => h.query }));
vi.mock("@/components/RequireArea", () => ({ RequireArea: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("./LectureStudioPage", () => ({ default: () => <p>studio page</p> }));

afterEach(() => { cleanup(); h.query = { data: undefined, isLoading: false }; });

const open = () => render(
  <MemoryRouter initialEntries={["/studio/lectures/4"]}>
    <Routes>
      <Route path="/" element={<p>overview</p>} />
      <Route path="/studio/lectures/:lectureId" element={<StudioRoute />} />
    </Routes>
  </MemoryRouter>,
);

describe("StudioRoute", () => {
  it("is hidden while lecture_studio is off, even with the other interactive features on", async () => {
    h.query = { data: ["interactive_questions", "lecture_chapters"], isLoading: false };
    open();
    expect(await screen.findByText("overview")).toBeTruthy();
    expect(screen.queryByText("studio page")).toBeNull();
  });

  it("shows nothing while the features are loading", () => {
    h.query = { data: undefined, isLoading: true };
    open();
    expect(screen.queryByText("studio page")).toBeNull();
    expect(screen.queryByText("overview")).toBeNull();
  });

  it("opens the studio while lecture_studio is on", async () => {
    h.query = { data: ["lecture_studio"], isLoading: false };
    open();
    expect(await screen.findByText("studio page")).toBeTruthy();
  });
});
