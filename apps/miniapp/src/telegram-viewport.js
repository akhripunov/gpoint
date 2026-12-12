// One app-lifetime bridge for Telegram/WebView geometry. No second SDK.
const installations = new WeakMap();
const initializedApps = new WeakSet();
const sides = ["top", "right", "bottom", "left"];
const positive = value => typeof value === "number" && Number.isFinite(value) && value > 0;
const inset = value => typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;

function initializeNativeApp(win, root, app) {
  // Telegram's script also exposes WebApp in a regular browser.
  if ((!app.initData && (!app.platform || app.platform === "unknown")) || initializedApps.has(app)) return;
  initializedApps.add(app);

  const background = win.getComputedStyle(root).getPropertyValue("--gpoint-background-primary").trim() || "#050607";
  if (app.isVersionAtLeast?.("6.9")) app.setHeaderColor?.(background);
  else if (app.isVersionAtLeast?.("6.1")) app.setHeaderColor?.("bg_color");
  if (app.isVersionAtLeast?.("6.1")) app.setBackgroundColor?.(background);
  if (app.isVersionAtLeast?.("7.10")) app.setBottomBarColor?.(background);

  if (app.isVersionAtLeast?.("7.7")) app.disableVerticalSwipes?.();

  if (app.isFullscreen) return;
  if (!app.isVersionAtLeast?.("8.0") || typeof app.requestFullscreen !== "function") {
    app.expand?.();
    return;
  }

  let pending = true;
  function stopListening() {
    if (!pending) return;
    pending = false;
    app.offEvent?.("fullscreenFailed", onFailure);
  }
  function onFailure({ error } = {}) {
    if (!pending) return;
    stopListening();
    if (error !== "ALREADY_FULLSCREEN" && !app.isFullscreen) app.expand?.();
  }
  function onChange() {
    if (app.isFullscreen) stopListening();
  }
  app.onEvent?.("fullscreenFailed", onFailure);
  try {
    app.requestFullscreen();
  } catch {
    onFailure();
  }
  return { stopListening, onChange };
}

export function resolveViewport({ innerHeight, visualHeight, visualScale, visualTop, telegramHeight, stableHeight }) {
  // Pinch-zoom is not a keyboard resize. Keep the layout usable at normal zoom.
  const unzoomed = !positive(visualScale) || Math.abs(visualScale - 1) < 0.01;
  const heights = [innerHeight, telegramHeight, unzoomed ? visualHeight : undefined].filter(positive);
  const height = heights.length ? Math.min(...heights) : undefined;
  return { height, stableHeight: positive(stableHeight) ? stableHeight : positive(innerHeight) ? innerHeight : height,
    visualTop: unzoomed ? inset(visualTop) : 0 };
}

export function installTelegramViewport(win = window) {
  if (installations.has(win)) return installations.get(win);
  const root = win.document.documentElement;
  const vv = win.visualViewport;
  let app;
  let fullscreenRequest;
  let frame = null;
  let disposed = false;
  const events = ["viewportChanged", "safeAreaChanged", "contentSafeAreaChanged", "fullscreenChanged", "activated"];
  const vars = new Set();
  function write(name, value) {
    if (!Number.isFinite(value)) return;
    vars.add(name);
    const next = `${value}px`;
    if (root.style.getPropertyValue(name) !== next) root.style.setProperty(name, next);
  }
  function attach() {
    const next = win.Telegram?.WebApp;
    if (next === app) return;
    if (app) for (const event of events) app.offEvent?.(event, schedule);
    fullscreenRequest?.stopListening();
    app = next;
    if (app) for (const event of events) app.onEvent?.(event, schedule);
    fullscreenRequest = app && initializeNativeApp(win, root, app);
  }
  function update() {
    frame = null;
    if (disposed) return;
    attach();
    fullscreenRequest?.onChange();
    root.toggleAttribute("data-telegram-fullscreen", app?.isFullscreen === true);
    const geometry = resolveViewport({
      innerHeight: win.innerHeight, visualHeight: vv?.height, visualScale: vv?.scale, visualTop: vv?.offsetTop,
      telegramHeight: app?.viewportHeight, stableHeight: app?.viewportStableHeight,
    });
    write("--gpoint-viewport-height", geometry.height);
    write("--gpoint-viewport-stable-height", geometry.stableHeight);
    write("--gpoint-visual-top", geometry.visualTop);
    for (const side of sides) {
      // Preserve the two independent native measurements. CSS consumers must
      // account for their own parent/header padding; never subtract keyboard twice.
      write(`--gpoint-device-inset-${side}`, inset(app?.safeAreaInset?.[side]));
      write(`--gpoint-content-inset-${side}`, inset(app?.contentSafeAreaInset?.[side]));
    }
  }
  function schedule() {
    if (!disposed && frame === null) frame = win.requestAnimationFrame(update);
  }
  const domEvents = ["resize", "orientationchange", "pageshow"];
  for (const event of domEvents) win.addEventListener(event, schedule);
  win.document.addEventListener("DOMContentLoaded", schedule);
  vv?.addEventListener("resize", schedule);
  vv?.addEventListener("scroll", schedule);
  function cleanup() {
    if (disposed) return;
    disposed = true;
    if (frame !== null) win.cancelAnimationFrame(frame);
    for (const event of domEvents) win.removeEventListener(event, schedule);
    win.document.removeEventListener("DOMContentLoaded", schedule);
    vv?.removeEventListener("resize", schedule);
    vv?.removeEventListener("scroll", schedule);
    if (app) for (const event of events) app.offEvent?.(event, schedule);
    fullscreenRequest?.stopListening();
    root.removeAttribute("data-telegram-fullscreen");
    for (const name of vars) root.style.removeProperty(name);
    installations.delete(win);
  }
  installations.set(win, cleanup);
  update();
  return cleanup;
}
