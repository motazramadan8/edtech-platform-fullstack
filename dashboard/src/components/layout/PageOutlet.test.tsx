import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { lazy, type ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ChunkBoundary, PageOutlet } from "./PageOutlet";

const Boom = ({ error }: { error: Error }) => { throw error; };

describe("PageOutlet", () => {
  it("shows the loading line while a page chunk loads, then the page", async () => {
    let resolve!: (m: { default: () => ReactElement }) => void;
    const Page = lazy(() => new Promise<{ default: () => ReactElement }>((r) => { resolve = r; }));
    render(<MemoryRouter initialEntries={["/x"]}><Routes><Route element={<PageOutlet />}><Route path="/x" element={<Page />} /></Route></Routes></MemoryRouter>);
    expect(screen.getByRole("status")).toBeTruthy();
    resolve({ default: () => <p>the page</p> });
    expect(await screen.findByText("the page")).toBeTruthy();
  });

  it("a chunk that fails to load shows the retry message", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<ChunkBoundary><Boom error={new TypeError("Failed to fetch dynamically imported module: /assets/p.js")} /></ChunkBoundary>);
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("any other error is not caught here (it reaches the router as before)", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<ChunkBoundary><Boom error={new Error("a bug in the page")} /></ChunkBoundary>)).toThrow("a bug in the page");
  });
});
