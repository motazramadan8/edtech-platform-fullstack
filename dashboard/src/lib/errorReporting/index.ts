/**
 * Browser error reporting, OFF unless the build has a DSN (docs/ERROR_MONITORING.md).
 *
 * The DSN is baked in at build time: VITE_SENTRY_DSN, which release images take from the client's
 * clients/<slug>/build.json "errorReportingDsn" (scripts/release.py). Without it the check below is a constant
 * false, the bundler drops the dynamic import, and the build ships no SDK and sends nothing.
 * Release = the platform version (VITE_PLATFORM_VERSION, from the image's PLATFORM_VERSION); environment = the
 * client slug (VITE_CLIENT).
 */
import type { RootOptions } from "react-dom/client";
import type { Capture } from "./sentry";

const DSN: string | undefined = import.meta.env.VITE_SENTRY_DSN;

let capture: Promise<Capture | null> | null = null;

/** Load and start the SDK (once). Call after the first render: the chunk loads off the critical path. */
export function startErrorReporting(): void {
  if (!DSN || capture) return;
  capture = import("./sentry").then(
    (sdk) =>
      sdk.start({
        dsn: DSN,
        release: import.meta.env.VITE_PLATFORM_VERSION || undefined,
        environment: import.meta.env.VITE_CLIENT || undefined,
      }),
    () => null,
  );
}

/** Report an error caught by an error boundary. A no-op when reporting is off. */
export function reportError(error: unknown, componentStack?: string | null): void {
  if (!DSN || !capture) return;
  void capture.then((send) => send?.(error, componentStack ?? undefined));
}

/**
 * createRoot options. The staff app has no error boundary of its own, but React Router's route error screen is
 * one, and an error it catches never reaches window.onerror: with reporting on, errors caught by any boundary are
 * reported too (and still logged). Empty when reporting is off, so React keeps its defaults.
 */
export function rootErrorOptions(): RootOptions {
  if (!DSN) return {};
  return {
    onCaughtError: (error, info) => {
      console.error(error);
      reportError(error, info.componentStack);
    },
  };
}
