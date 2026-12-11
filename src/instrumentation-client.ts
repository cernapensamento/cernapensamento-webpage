// This file configures the initialization of Sentry on the client.
// Dynamically imports @sentry/nextjs on first user interaction or runtime error
// so Sentry + Replay never inflate the critical-path JS bundle or block mobile TBT.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

let sentryModule: typeof import("@sentry/nextjs") | null = null;
let initPromise: Promise<typeof import("@sentry/nextjs")> | null = null;

function initSentryClient(): Promise<typeof import("@sentry/nextjs")> {
  if (initPromise) return initPromise;
  initPromise = import("@sentry/nextjs").then((Sentry) => {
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
  });
  return initPromise;
}

if (typeof window !== "undefined") {
  const triggerInit = () => {
    window.removeEventListener("pointerdown", triggerInit);
    window.removeEventListener("keydown", triggerInit);
    window.removeEventListener("error", triggerInit);
    window.removeEventListener("unhandledrejection", triggerInit);
    void initSentryClient();
  };

  window.addEventListener("pointerdown", triggerInit, { once: true, passive: true });
  window.addEventListener("keydown", triggerInit, { once: true, passive: true });
  window.addEventListener("error", triggerInit, { once: true });
  window.addEventListener("unhandledrejection", triggerInit, { once: true });
}

export function onRouterTransitionStart(
  url: string,
  navigationType: "push" | "replace" | "traverse"
) {
  if (sentryModule) {
    sentryModule.captureRouterTransitionStart(url, navigationType);
  }
}
