// This file configures the initialization of Sentry on the client.
// Dynamically imports @sentry/nextjs on first user interaction, runtime error,
// or error-boundary capture so Sentry + Replay never block initial load or TBT.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

let sentryModule: typeof import("@sentry/nextjs") | null = null;
let initPromise: Promise<typeof import("@sentry/nextjs") | null> | null = null;

export function initSentryClient(): Promise<typeof import("@sentry/nextjs") | null> {
  if (sentryModule) return Promise.resolve(sentryModule);
  if (initPromise) return initPromise;

  initPromise = import("@sentry/nextjs")
    .then((Sentry) => {
      sentryModule = Sentry;
      Sentry.init({
        dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
        tracesSampleRate: 0.1,
        enableLogs: true,
        replaysSessionSampleRate: 0.0,
        replaysOnErrorSampleRate: 1.0,
        dataCollection: {},
      });

      void Sentry.lazyLoadIntegration("replayIntegration")
        .then((replayIntegration) => {
          Sentry.addIntegration(replayIntegration());
        })
        .catch(() => {
          // Non-critical: ignore if Replay fails to load on restricted networks
        });

      return Sentry;
    })
    .catch(() => {
      // Clear failed state so a subsequent interaction or error can retry
      initPromise = null;
      if (typeof window !== "undefined") {
        registerTriggers();
      }
      return null;
    });

  return initPromise;
}

function handleInteractionTrigger() {
  removeTriggers();
  void initSentryClient();
}

function handleErrorTrigger(event: ErrorEvent) {
  removeTriggers();
  const captured = event.error ?? (event.message ? new Error(event.message) : null);
  void initSentryClient().then((Sentry) => {
    if (Sentry && captured) {
      Sentry.captureException(captured);
    }
  });
}

function handleRejectionTrigger(event: PromiseRejectionEvent) {
  removeTriggers();
  const captured = event.reason;
  void initSentryClient().then((Sentry) => {
    if (Sentry && captured !== undefined) {
      Sentry.captureException(captured);
    }
  });
}

function registerTriggers() {
  window.addEventListener("pointerdown", handleInteractionTrigger, { once: true, passive: true });
  window.addEventListener("keydown", handleInteractionTrigger, { once: true, passive: true });
  window.addEventListener("error", handleErrorTrigger, { once: true });
  window.addEventListener("unhandledrejection", handleRejectionTrigger, { once: true });
}

function removeTriggers() {
  window.removeEventListener("pointerdown", handleInteractionTrigger);
  window.removeEventListener("keydown", handleInteractionTrigger);
  window.removeEventListener("error", handleErrorTrigger);
  window.removeEventListener("unhandledrejection", handleRejectionTrigger);
}

if (typeof window !== "undefined") {
  registerTriggers();
}

export function onRouterTransitionStart(
  url: string,
  navigationType: "push" | "replace" | "traverse"
) {
  if (sentryModule) {
    sentryModule.captureRouterTransitionStart(url, navigationType);
  }
}
