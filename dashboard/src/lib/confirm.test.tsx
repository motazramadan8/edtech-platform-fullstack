import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmContext, useConfirm, type ConfirmFn, type ConfirmOptions } from "./confirm";
import { ReadOnlyContext } from "./suspension";

afterEach(cleanup);

function ask(paused: boolean, options: ConfirmOptions) {
  const seen = vi.fn<ConfirmFn>(() => Promise.resolve(false));
  let confirm: ConfirmFn = () => Promise.resolve(false);
  function Probe() { confirm = useConfirm(); return null; }
  render(
    <ConfirmContext.Provider value={seen}>
      <ReadOnlyContext.Provider value={paused}><Probe /></ReadOnlyContext.Provider>
    </ConfirmContext.Provider>,
  );
  void confirm(options);
  return seen.mock.calls[0][0];
}

describe("useConfirm while the service is paused", () => {
  it("a write prompt shows the pause reason and only a close button (blockedReason), so it cannot confirm", () => {
    expect(ask(true, { title: "Delete?" }).blockedReason).toBe("The platform is paused");
  });
  it("not paused, a prompt that writes nothing, or one already blocked: unchanged", () => {
    expect(ask(false, { title: "Delete?" }).blockedReason).toBeUndefined();
    expect(ask(true, { title: "Leave?", write: false }).blockedReason).toBeUndefined();
    expect(ask(true, { title: "Delete?", blockedReason: "In use" }).blockedReason).toBe("In use");
  });
  it("a prompt opened before the pause cannot confirm a write once the pause has begun", async () => {
    let answer: (ok: boolean) => void = () => {};
    const seen: ConfirmFn = () => new Promise<boolean>((r) => { answer = r; });
    let confirm: ConfirmFn = () => Promise.resolve(false);
    function Probe() { confirm = useConfirm(); return null; }
    const tree = (paused: boolean) => (
      <ConfirmContext.Provider value={seen}>
        <ReadOnlyContext.Provider value={paused}><Probe /></ReadOnlyContext.Provider>
      </ConfirmContext.Provider>
    );
    const { rerender } = render(tree(false));
    const write = confirm({ title: "Delete?" });
    rerender(tree(true));
    await act(async () => answer(true));
    await expect(write).resolves.toBe(false);

    rerender(tree(false));
    const again = confirm({ title: "Delete?" });
    await act(async () => answer(true));
    await expect(again).resolves.toBe(true);
  });
});
