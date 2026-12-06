/** The staff kit's list pieces (wave 4) and the Table's keyboard rows and sticky header: RTL and LTR, light and dark. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Dialog, EmptyState, Meter, Notice, PageNav, SearchField, StatTile } from "./list";
import { Btn, Table } from "./ui";

afterEach(cleanup);

const combos = (["rtl", "ltr"] as const).flatMap((dir) => (["light", "dark"] as const).map((theme) => [dir, theme] as const));

describe.each(combos)("%s, %s", (dir, theme) => {
  it("every piece renders with tokens only", () => {
    const { container } = render(
      <div dir={dir} className="staff-v2" data-staff-theme={theme}>
        <SearchField value="" onChange={() => {}} label="Fixture search" />
        <EmptyState title="Fixture empty" hint="Fixture hint" action={<Btn>Fixture action</Btn>} />
        <PageNav page={2} total={45} onChange={() => {}} />
        <StatTile label="Fixture stat" value={12} />
        <Meter pct={140} label="Fixture meter" />
        <Notice tone="warn">Fixture notice</Notice>
      </div>,
    );
    expect(screen.getByRole("searchbox", { name: "Fixture search" })).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: "Fixture meter" })).toHaveAttribute("aria-valuenow", "100");
    expect(screen.getByRole("button", { name: "2" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("21–40 of 45")).toBeInTheDocument();
    const classes = [...container.querySelectorAll("[class]")].map((el) => el.getAttribute("class") ?? "").join(" ");
    expect(classes).not.toMatch(/#[0-9a-f]{3,8}|rgb\(/i);
  });
});

describe("page nav", () => {
  it("nothing for one page; previous and next move by one", () => {
    const go = vi.fn();
    const { container } = render(<PageNav page={1} total={20} onChange={go} />);
    expect(container).toBeEmptyDOMElement();
    cleanup();
    render(<PageNav page={2} total={60} onChange={go} />);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(go.mock.calls).toEqual([[3], [1]]);
  });
});

describe("dialog", () => {
  it("named by its title, focus moves in, Escape and the close button close it", () => {
    const close = vi.fn();
    render(<Dialog title="Fixture dialog" onClose={close} footer={<Btn>Fixture ok</Btn>}><input aria-label="Fixture field" /></Dialog>);
    const dialog = screen.getByRole("dialog", { name: "Fixture dialog" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("textbox", { name: "Fixture field" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(close).toHaveBeenCalledTimes(2);
  });
});

describe("table rows that open something", () => {
  const rows = [{ id: 1, name: "Fixture one" }, { id: 2, name: "Fixture two" }];
  const columns = [
    { key: "name", header: "Name", cell: (r: { id: number; name: string }) => r.name },
    { key: "act", header: "", cell: () => <button type="button">Fixture inner</button> },
  ];
  it("reachable with Tab, open with Enter or Space, named by rowLabel; inner buttons keep their own keys", () => {
    const pick = vi.fn();
    render(<Table caption="Fixture rows" columns={columns} rows={rows} rowKey={(r) => r.id} onRowClick={pick} rowLabel={(r) => r.name} stickyHeader />);
    const one = screen.getByRole("row", { name: "Fixture one" });
    expect(one).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(one, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("row", { name: "Fixture two" }), { key: " " });
    fireEvent.keyDown(one, { key: "a" });
    fireEvent.keyDown(within(one).getByRole("button"), { key: "Enter" });
    expect(pick.mock.calls).toEqual([[rows[0]], [rows[1]]]);
    expect(screen.getByRole("table").querySelector("thead")?.className).toMatch(/sticky/);
  });

  it("rows without onRowClick are not in the tab order", () => {
    render(<Table caption="Fixture rows" columns={columns} rows={rows} rowKey={(r) => r.id} />);
    expect(screen.getAllByRole("row").filter((r) => r.hasAttribute("tabindex"))).toHaveLength(0);
  });
});
