import { afterEach, describe, expect, it, vi } from "vitest";

// The SDK is mocked: these tests never load it and never send anything (no real DSN anywhere).
const sentry = vi.hoisted(() => ({ init: vi.fn(), captureException: vi.fn() }));
vi.mock("@sentry/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sentry/browser")>()),
  init: sentry.init,
  captureException: sentry.captureException,
}));

const FAKE_DSN = "https://0123456789abcdef0123456789abcdef@errors.example.invalid/1";

async function load(env: Record<string, string>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return import("./index");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("error reporting is off without a DSN", () => {
  it("never starts the SDK and reports nothing", async () => {
    const { startErrorReporting, reportError } = await load({ VITE_SENTRY_DSN: "" });
    startErrorReporting();
    reportError(new Error("x"), "\n    at Section");
    await new Promise((r) => setTimeout(r, 0));
    expect(sentry.init).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("leaves React's root error handling at its defaults", async () => {
    const { rootErrorOptions } = await load({ VITE_SENTRY_DSN: "" });
    expect(rootErrorOptions()).toEqual({});
  });
});

describe("with a DSN", () => {
  it("starts once with the privacy options; release = platform version, environment = client slug", async () => {
    const { startErrorReporting } = await load({
      VITE_SENTRY_DSN: FAKE_DSN, VITE_PLATFORM_VERSION: "v1.2.3", VITE_CLIENT: "some-client",
    });
    startErrorReporting();
    startErrorReporting();
    await vi.waitFor(() => expect(sentry.init).toHaveBeenCalledTimes(1));
    const options = sentry.init.mock.calls[0][0];
    expect(options).toMatchObject({
      dsn: FAKE_DSN, release: "v1.2.3", environment: "some-client",
      sendClientReports: false, tracesSampleRate: 0, tracePropagationTargets: [], defaultIntegrations: false,
      dataCollection: {
        userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false,
        stackFrameVariables: false, frameContextLines: 0,
      },
    });
    const names = options.integrations.map((i: { name: string }) => i.name).sort();
    expect(names).toEqual([
      "Breadcrumbs", "BrowserApiErrors", "Console", "Dedupe", "EventFilters", "FunctionToString",
      "GlobalHandlers", "LinkedErrors",
    ]);
    // No session tracking, request headers, tracing or Replay.
    for (const absent of ["BrowserSession", "HttpContext", "BrowserTracing", "Replay", "ReplayCanvas"]) {
      expect(names).not.toContain(absent);
    }
    expect(options.beforeBreadcrumb({ category: "ui.input", message: "input" })).toBeNull();
    expect(options.beforeSend({ user: { id: "1" }, type: undefined }).user).toBeUndefined();
  });

  it("root options report errors a boundary caught (React Router's route error screen), and still log them", async () => {
    const { startErrorReporting, rootErrorOptions } = await load({ VITE_SENTRY_DSN: FAKE_DSN });
    startErrorReporting();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("route failed");
    rootErrorOptions().onCaughtError?.(error, { componentStack: "\n    at Route" });
    await vi.waitFor(() => expect(sentry.captureException).toHaveBeenCalledTimes(1));
    expect(sentry.captureException).toHaveBeenCalledWith(error, { contexts: { react: { componentStack: "\n    at Route" } } });
    expect(log).toHaveBeenCalledWith(error);
    log.mockRestore();
  });

  it("an error boundary's report reaches captureException with the component stack", async () => {
    const { startErrorReporting, reportError } = await load({ VITE_SENTRY_DSN: FAKE_DSN });
    startErrorReporting();
    const error = new Error("boom");
    reportError(error, "\n    at Section");
    await vi.waitFor(() => expect(sentry.captureException).toHaveBeenCalledTimes(1));
    expect(sentry.captureException).toHaveBeenCalledWith(error, {
      contexts: { react: { componentStack: "\n    at Section" } },
    });
  });
});
