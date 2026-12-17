import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { lazy, type ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ChunkBoundary, PageOutlet } from "./PageOutlet";

const Boom = ({ error }: { error: Error }) => { throw error; };

describe("PageOutlet", () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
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

  it("a param-only navigation keeps the page mounted (no remount, state kept)", async () => {
    const { useState } = await import("react");
    const { Link } = await import("react-router-dom");
    const { fireEvent } = await import("@testing-library/react");
    function Counter() { const [n, setN] = useState(0); return <div><button onClick={() => setN(n + 1)}>n={n}</button><Link to="/c/2">next</Link></div>; }
    render(<MemoryRouter initialEntries={["/c/1"]}><Routes><Route element={<PageOutlet />}><Route path="/c/:id" element={<Counter />} /></Route></Routes></MemoryRouter>);
    fireEvent.click(screen.getByText("n=0"));
    fireEvent.click(screen.getByText("next"));
    expect(await screen.findByText("n=1")).toBeTruthy();
  });

  it("the retry message clears on the next navigation", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fail = true;
    const Page = () => (fail ? <Boom error={new TypeError("Failed to fetch dynamically imported module: /a.js")} /> : <p>ok</p>);
    const { rerender } = render(<ChunkBoundary resetKey="/a"><Page /></ChunkBoundary>);
    expect(screen.getByRole("alert")).toBeTruthy();
    fail = false;
    rerender(<ChunkBoundary resetKey="/b"><Page /></ChunkBoundary>);
    expect(screen.getByText("ok")).toBeTruthy();
  });

  it("any other error is not caught here (it reaches the router as before)", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<ChunkBoundary><Boom error={new Error("a bug in the page")} /></ChunkBoundary>)).toThrow("a bug in the page");
  });
});
