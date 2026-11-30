/**
 * Shell staleness detection.
 *
 * The service worker serves the app shell stale-while-revalidate, so the
 * first load after a deploy always runs the previous bundle. sw.js itself
 * rarely changes, so the SW-update prompt (which fires on a changed worker)
 * cannot cover bundle-only deploys.
 *
 * Every build stamps the same marker into the JS bundle (__APP_BUILD_ID__)
 * and into /version.json. The running bundle fetches /version.json through
 * the network (the service worker never caches it) and, when its marker
 * differs, raises the same tenderagent:sw-update event the SW path uses, so
 * the user gets the Refresh/Later prompt instead of silently running stale
 * code. Refreshing is always the user's choice (unsaved work is protected by
 * SwUpdatePrompt's confirmation); detection never reloads on its own.
 *
 * Failures (offline, dev server without version.json) stay silent: no
 * prompt, no retry storm.
 */

const MIN_CHECK_INTERVAL_MS = 60_000;

let lastCheckAt = 0;
let updateNotified = false;

async function checkForNewerShell(): Promise<void> {
  if (updateNotified) return;
  const now = Date.now();
  if (now - lastCheckAt < MIN_CHECK_INTERVAL_MS) return;
  lastCheckAt = now;
  try {
    const res = await fetch('/version.json', { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as { buildId?: unknown };
    if (typeof data.buildId === 'string' && data.buildId && data.buildId !== __APP_BUILD_ID__) {
      updateNotified = true;
      window.dispatchEvent(new CustomEvent('tenderagent:sw-update'));
    }
  } catch {
    // Offline or pre-versioning deploy: stay quiet, try again next time.
  }
}

export function startShellVersionCheck(): void {
  // First load after a deploy is exactly the stale case: check immediately.
  void checkForNewerShell();
  // Returning to an already-open tab later (a deploy can land while the tab
  // sits open) re-checks, throttled.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkForNewerShell();
  });
}
