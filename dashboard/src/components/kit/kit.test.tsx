/** The staff kit (plan PR 15): every piece renders in RTL and LTR, light and dark (docs/design/redesign.md §2.2), and
 *  the interactive ones keep their keyboard and screen-reader behaviour. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { Alert, Btn, Card, CardTitle, Chip, Field, InspectorPanel, Input, Muted, SearchInput, Select, StaffTopBar, Status, Table, TablePager, Tabs, Textarea } from "./ui";
import { btnClass, INPUT } from "./styles";
import * as builderUi from "@/pages/courses/v2/ui";
import * as builderStyles from "@/pages/courses/v2/styles";

afterEach(cleanup);

function frame(dir: "rtl" | "ltr", theme: "light" | "dark", children: ReactNode) {
  return render(<div dir={dir} className="staff-v2" data-staff-theme={theme}>{children}</div>);
}

const combos = (["rtl", "ltr"] as const).flatMap((dir) => (["light", "dark"] as const).map((theme) => [dir, theme] as const));

describe.each(combos)("%s, %s", (dir, theme) => {
  it("every piece renders with tokens only", () => {
    const { container } = frame(dir, theme, (
      <>
        <StaffTopBar title="Fixture title" eyebrow="Fixture eyebrow" actions={<Btn tone="primary">Fixture action</Btn>} />
        <Card><CardTitle actions={<Chip tone="good" dot>Fixture chip</Chip>}>Fixture card</CardTitle><Muted>Fixture muted</Muted></Card>
        <Field label="Fixture field" hint="Fixture hint"><Input defaultValue="x" /></Field>
        <Field label="Fixture select"><Select defaultValue="a"><option value="a">A</option></Select></Field>
        <Field label="Fixture notes" error="Fixture error"><Textarea defaultValue="y" aria-invalid /></Field>
        <Alert message="Fixture alert" />
        <Status>Fixture status</Status>
        <InspectorPanel title="Fixture inspector" onClose={() => {}}><p>Fixture body</p></InspectorPanel>
        <Tabs label="Fixture tabs" tabs={[{ id: "a", label: "A" }, { id: "b", label: "B", count: 2 }]} value="a" onChange={() => {}} />
        <Table caption="Fixture rows" columns={[{ key: "n", header: "Name", cell: (r: { n: string }) => r.n }]} rows={[{ n: "one" }]} rowKey={(r) => r.n} />
      </>
    ));
    expect(screen.getByRole("heading", { level: 1, name: "Fixture title" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Fixture alert");
    expect(screen.getByRole("status")).toHaveTextContent("Fixture status");
    expect(screen.getByRole("complementary", { name: "Fixture inspector" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /^Fixture field/ })).toBeInTheDocument();
    expect(screen.getByText("Fixture error").className).toMatch(/text-ui-bad/);
    // no colour literal anywhere: every class is a token or layout class
    const classes = [...container.querySelectorAll("[class]")].map((el) => el.getAttribute("class") ?? "").join(" ");
    expect(classes).not.toMatch(/#[0-9a-f]{3,8}|rgb\(/i);
  });
});

describe("moved unchanged from the course builder", () => {
  it("the builder's imports are the kit's own pieces", () => {
    expect(builderUi.Btn).toBe(Btn);
    expect(builderUi.Field).toBe(Field);
    expect(builderUi.Card).toBe(Card);
    expect(builderUi.Chip).toBe(Chip);
    expect(builderStyles.btnClass).toBe(btnClass);
    expect(builderStyles.INPUT).toBe(INPUT);
  });
});

describe("tabs", () => {
  function Harness({ dir }: { dir: "rtl" | "ltr" }) {
    const [v, setV] = useState<"a" | "b" | "c">("a");
    return <div dir={dir}><Tabs label="Modes" tabs={[{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }]} value={v} onChange={setV} /></div>;
  }
  it("one tab stop; arrow keys follow the reading direction, Home and End jump", () => {
    render(<Harness dir="ltr" />);
    const list = screen.getByRole("tablist", { name: "Modes" });
    expect(within(list).getAllByRole("tab").map((x) => x.tabIndex)).toEqual([0, -1, -1]);
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "B" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(list, { key: "End" });
    expect(screen.getByRole("tab", { name: "C" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "A" })).toHaveAttribute("aria-selected", "true");
    cleanup();

    render(<Harness dir="rtl" />);
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowLeft" });
    expect(screen.getByRole("tab", { name: "B" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "Home" });
    expect(screen.getByRole("tab", { name: "A" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("table", () => {
  const columns = [
    { key: "name", header: "Name", cell: (r: { id: number; name: string; n: number }) => r.name },
    { key: "n", header: "Count", cell: (r: { id: number; name: string; n: number }) => r.n },
  ];
  it("a captioned table with header cells; rows can be picked; an empty state in place of rows", () => {
    const pick = vi.fn();
    render(<Table caption="Fixture students" columns={columns} rows={[{ id: 1, name: "Fixture one", n: 3 }, { id: 2, name: "Fixture two", n: 4 }]}
      rowKey={(r) => r.id} onRowClick={pick} selectedKey={2} />);
    const table = screen.getByRole("table", { name: "Fixture students" });
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Name", "Count"]);
    fireEvent.click(screen.getByText("Fixture one"));
    expect(pick).toHaveBeenCalledWith({ id: 1, name: "Fixture one", n: 3 });
    expect(screen.getByText("Fixture two").closest("tr")).toHaveAttribute("aria-selected", "true");
    cleanup();

    render(<Table caption="Fixture students" columns={columns} rows={[]} rowKey={(r) => r.id} />);
    expect(screen.getByRole("cell")).toHaveTextContent("Nothing here yet.");
  });
});

describe("inspector", () => {
  it("closes on its button", () => {
    const close = vi.fn();
    render(<InspectorPanel title="Fixture item" onClose={close}><p>x</p></InspectorPanel>);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(close).toHaveBeenCalled();
  });
});

describe("table: sticky header, busy state, search and pages (wave 4)", () => {
  const columns = [{ key: "name", header: "Name", cell: (r: { id: number }) => `Fixture ${r.id}` }];
  it("the sticky header stays on top of its own scroll box; busy rows are marked", () => {
    const { container } = render(<Table caption="Fixture rows" columns={columns} rows={[{ id: 1 }]} rowKey={(r) => r.id} stickyHeader busy />);
    expect(screen.getByRole("columnheader").className).toMatch(/\bsticky\b.*\btop-0\b/);
    const box = container.firstElementChild as HTMLElement;
    expect(box).toHaveClass("relative");   // holds the hidden caption and headings inside the scroll box
    expect(box.className).toMatch(/overflow-auto/);
    expect(box).toHaveAttribute("aria-busy", "true");
    cleanup();
    const plain = render(<Table caption="Fixture rows" columns={columns} rows={[{ id: 1 }]} rowKey={(r) => r.id} />);
    expect(screen.getByRole("columnheader").className).not.toMatch(/\bsticky\b/);
    expect(plain.container.firstElementChild).not.toHaveAttribute("aria-busy");
  });

  it("a labelled search box", () => {
    const change = vi.fn();
    render(<SearchInput label="Fixture search" onChange={change} />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Fixture search" }), { target: { value: "x" } });
    expect(change).toHaveBeenCalled();
  });

  it("the pager: nothing for one page; previous, numbers and next otherwise", () => {
    const go = vi.fn();
    const { container } = render(<TablePager page={1} total={20} onChange={go} />);
    expect(container).toBeEmptyDOMElement();
    cleanup();
    render(<TablePager page={2} total={95} onChange={go} />);
    const nav = screen.getByRole("navigation");
    expect(nav).toHaveTextContent("21–40");
    expect(within(nav).getByRole("button", { name: "2" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(within(nav).getByRole("button", { name: "Next page" }));
    expect(go).toHaveBeenLastCalledWith(3);
    fireEvent.click(within(nav).getByRole("button", { name: "Previous page" }));
    expect(go).toHaveBeenLastCalledWith(1);
    fireEvent.click(within(nav).getByRole("button", { name: "5" }));
    expect(go).toHaveBeenLastCalledWith(5);
  });

  it("the pager: rows shown, the total and page x of y; prev / next stop at the ends; busy disables it", () => {
    const go = vi.fn();
    render(<TablePager page={3} total={45} onChange={go} />);
    const nav = screen.getByRole("navigation", { name: "Pagination" });
    expect(nav).toHaveTextContent("Showing 41–45 of 45");
    expect(nav).toHaveTextContent("Page 3 of 3");
    expect(within(nav).getByRole("button", { name: "Next page" })).toBeDisabled();
    expect(within(nav).getByRole("button", { name: "Previous page" })).toBeEnabled();
    fireEvent.click(within(nav).getByRole("button", { name: "3" }));   // the current page: no request
    expect(go).not.toHaveBeenCalled();
    cleanup();
    render(<TablePager page={1} total={45} onChange={go} busy />);
    expect(screen.getByRole("navigation")).toHaveAttribute("aria-busy", "true");
    expect(within(screen.getByRole("navigation")).getByRole("button", { name: "Next page" })).toBeDisabled();
    expect(within(screen.getByRole("navigation")).getByRole("button", { name: "2" })).toBeDisabled();
  });

  it("the pager: a server-clamped page past the end shows the last page", () => {
    render(<TablePager page={9} total={45} onChange={() => {}} />);
    expect(screen.getByRole("navigation")).toHaveTextContent("Page 3 of 3");
    expect(within(screen.getByRole("navigation")).getByRole("button", { name: "3" })).toHaveAttribute("aria-current", "page");
  });

  it("the pager: rows per page, when offered, from 20 / 50 / 100; shown even on one page while it matters", () => {
    const size = vi.fn();
    render(<TablePager page={1} total={45} pageSize={50} onChange={() => {}} onPageSizeChange={size} />);
    const nav = screen.getByRole("navigation");
    expect(nav).toHaveTextContent("Showing 1–45 of 45");
    expect(within(nav).queryByRole("button", { name: "Next page" })).toBeNull();   // one page of 50
    const select = within(nav).getByRole("combobox", { name: "Rows per page" });
    expect([...(select as HTMLSelectElement).options].map((o) => o.value)).toEqual(["20", "50", "100"]);
    fireEvent.change(select, { target: { value: "100" } });
    expect(size).toHaveBeenCalledWith(100);
    cleanup();
    const { container } = render(<TablePager page={1} total={12} onChange={() => {}} onPageSizeChange={size} />);
    expect(container).toBeEmptyDOMElement();   // fits the smallest size: nothing to page or choose
  });
});
