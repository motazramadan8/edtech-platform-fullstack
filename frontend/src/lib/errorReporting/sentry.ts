/**
 * The Sentry-protocol SDK, loaded only by index.ts and only when the build has a DSN (docs/ERROR_MONITORING.md).
 * A build without one never imports this file, so it ships no chunk of it.
 *
 * Only the integrations listed here run (defaultIntegrations: false): no session tracking, no request headers
 * (httpContext), no tracing, no Replay, no client reports. Every event and breadcrumb goes through ./scrub.
 */
import {
  breadcrumbsIntegration,
  browserApiErrorsIntegration,
  captureException,
  consoleIntegration,
  dedupeIntegration,
  eventFiltersIntegration,
  functionToStringIntegration,
  globalHandlersIntegration,
  init,
  linkedErrorsIntegration,
} from "@sentry/browser";
import { scrubBreadcrumb, scrubEvent } from "./scrub";

export interface ReportingConfig {
  dsn: string;
  release?: string;
  environment?: string;
}

export type Capture = (error: unknown, componentStack?: string) => void;

export function start({ dsn, release, environment }: ReportingConfig): Capture {
  init({
    dsn,
    release,
    environment,
    // No user, cookies, headers, bodies, query strings, local variables or source lines from the SDK itself
    // (SDK 11's replacement for sendDefaultPii: false); ./scrub enforces the same rules on every event.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    sendClientReports: false,
    tracesSampleRate: 0,
    tracePropagationTargets: [],
    defaultIntegrations: false,
    integrations: [
      eventFiltersIntegration(),
      functionToStringIntegration(),
      browserApiErrorsIntegration(),
      consoleIntegration({ levels: ["error"] }), // console breadcrumbs: errors only
      breadcrumbsIntegration({ dom: true, fetch: true, xhr: true, history: true, sentry: false }),
      globalHandlersIntegration(),
      linkedErrorsIntegration(),
      dedupeIntegration(),
    ],
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
    beforeSend: (event) => scrubEvent(event, window.location.href),
  });
  return (error, componentStack) =>
    captureException(error, componentStack ? { contexts: { react: { componentStack } } } : undefined);
}
