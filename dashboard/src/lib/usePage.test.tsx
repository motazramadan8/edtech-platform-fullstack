/* usePage / usePageSize: the page of a server-paginated table lives in the URL (demo feedback G), so a reload and
   the back button land on the same page, and a filter change goes back to page 1 without asking for the old page. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { currentSearch, LocationProbe } from "@/test/pager";
import { pageSizeParam, usePage, usePageSize } from "./pagination";

afterEach(cleanup);

const seen: number[] = [];

function Table({ param }: { param?: string }) {
  const [filter, setFilter] = useState("");
  const [page, setPage] = usePage(filter, param);
  seen.push(page);   // every page the table would request
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="page">{page}</output>
      <button onClick={() => setPage(page + 1)}>next</button>
      <button onClick={() => setFilter((f) => `${f}x`)}>filter</button>
      <button onClick={() => navigate(-1)}>back</button>
    </>
  );
}

function open(url = "/list", param?: string) {
  seen.length = 0;
  return render(<MemoryRouter initialEntries={["/start", url]} initialIndex={1}><Table param={param} /><LocationProbe /></MemoryRouter>);
}
const page = () => Number(screen.getByTestId("page").textContent);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("usePage", () => {
  it("reads the page from the URL (a reload lands on the same page); junk means page 1", () => {
    open("/list?page=3&queue=proofs");
    expect(page()).toBe(3);
    cleanup();
    open("/list?page=abc");
    expect(page()).toBe(1);
  });

  it("turning a page writes ?page= and keeps the other parameters; back returns to the previous page", () => {
    open("/list?queue=proofs");
    click("next");
    expect(page()).toBe(2);
    expect(currentSearch().get("page")).toBe("2");
    expect(currentSearch().get("queue")).toBe("proofs");
    click("next");
    expect(currentSearch().get("page")).toBe("3");
    click("back");
    expect(page()).toBe(2);
  });

  it("a filter change goes back to page 1 at once (no request for the old page) and drops ?page=", async () => {
    open("/list?page=4&queue=proofs");
    expect(page()).toBe(4);
    seen.length = 0;
    await act(async () => click("filter"));
    expect(page()).toBe(1);
    expect(seen).not.toContain(4);
    expect(currentSearch().get("page")).toBeNull();
    expect(currentSearch().get("queue")).toBe("proofs");
  });

  it("a second list on the same screen uses its own parameter", () => {
    open("/list?page=2&sessions_page=5", "sessions_page");
    expect(page()).toBe(5);
    click("next");
    expect(currentSearch().get("sessions_page")).toBe("6");
    expect(currentSearch().get("page")).toBe("2");
  });
});

function Sized() {
  const [size, setSize] = usePageSize();
  return <><output data-testid="size">{size}</output><button onClick={() => setSize(50)}>fifty</button><button onClick={() => setSize(20)}>twenty</button></>;
}

describe("usePageSize", () => {
  it("rows per page come from ?page_size= (only 20 / 50 / 100); changing it goes back to page 1", () => {
    render(<MemoryRouter initialEntries={["/list?page=3&page_size=7"]}><Sized /><LocationProbe /></MemoryRouter>);
    expect(screen.getByTestId("size")).toHaveTextContent("20");
    click("fifty");
    expect(screen.getByTestId("size")).toHaveTextContent("50");
    expect(currentSearch().get("page_size")).toBe("50");
    expect(currentSearch().get("page")).toBeNull();
    click("twenty");
    expect(currentSearch().get("page_size")).toBeNull();
  });

  it("the default size is left out of the request", () => {
    expect(pageSizeParam(20)).toBeUndefined();
    expect(pageSizeParam(50)).toBe(50);
  });
});
