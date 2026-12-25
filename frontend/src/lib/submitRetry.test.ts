import { describe, expect, it } from "vitest";
import { sendProblem, type SendProblem } from "./submitRetry";

describe("sendProblem", () => {
  it("waits longer after each failure, with some randomness, and never past the last step", () => {
    let p: SendProblem | null = null;
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) { p = sendProblem({ status: "FETCH_ERROR" }, p, true, () => 0); waits.push(p.kind === "retry" ? p.waitMs : -1); }
    expect(waits).toEqual([2000, 5000, 10000, 20000, 30000, 30000, 30000]);
    expect(sendProblem({ status: 500 }, null, true, () => 1)).toEqual({ kind: "retry", tries: 1, waitMs: 3000 });
  });
  it("too many requests waits at least half a minute", () => {
    expect(sendProblem({ status: 429 }, null, true, () => 0)).toMatchObject({ kind: "retry", waitMs: 30000 });
  });
  it("any other refusal is final, with the server's words", () => {
    expect(sendProblem({ status: 403, data: { detail: "used up", code: "attempts_used_up" } }, null, true)).toEqual({ kind: "refused", message: "used up", handedIn: true, afterTime: true });
    expect(sendProblem({ status: 400, data: { answers: ["bad"] } }, null, false)).toMatchObject({ kind: "refused", message: "bad", handedIn: false, afterTime: false });
    expect(sendProblem({ status: 404, data: "<html>" }, null, true)).toMatchObject({ kind: "refused", message: null });
  });
});
