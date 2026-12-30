import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Pager } from "./Pagination";

afterEach(cleanup);

it("the shown range reads low to high in a right-to-left page: it is isolated as left-to-right", () => {
  render(<Pager page={2} total={45} pageSize={20} onChange={() => {}} label="items" />);
  expect(screen.getByRole("navigation").textContent).toContain("\u206621–40\u2069");
});
