/* Helpers for the table wiring tests (demo feedback G): where the page lives in the URL, and the kit pager. */
/* eslint-disable react-refresh/only-export-components -- test helpers, never hot-reloaded */
import { fireEvent, screen, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";

/** Render inside the router to read the current query string with `currentSearch()`. */
export function LocationProbe() {
  return <span data-testid="location-probe" hidden>{useLocation().search}</span>;
}

export const currentSearch = () => new URLSearchParams(screen.getByTestId("location-probe").textContent ?? "");

/** The kit pager (TablePager), by its landmark. Pass `index` when a screen shows two. */
export const pager = (index = 0) => screen.getAllByRole("navigation", { name: "Pagination" })[index];

export function nextPage(index = 0) {
  fireEvent.click(within(pager(index)).getByRole("button", { name: "Next page" }));
}

/** The `page` argument of the last call recorded as `[arg, ...]` or as `arg`. */
export function pageOf(call: unknown): number | undefined {
  const arg = (Array.isArray(call) ? call[0] : call) as { page?: number } | undefined;
  return arg?.page;
}
