// One app-lifetime bridge for Telegram/WebView geometry. No second SDK.
const installations = new WeakMap();
const initializedApps = new WeakSet();
const sides = ["top", "right", "bottom", "left"];
const positive = value => typeof value === "number" && Number.isFinite(value) && value > 0;
const inset = value => typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;

// Telegram's contentSafeAreaInset.top is the height of the native-control
// band. The shell already starts after the device inset, so the logo's local
// Y is half that band; its absolute Y is deviceInsetTop + localY.
export function resolveNativeHeaderCenterOffset({ isFullscreen, deviceInsetTop, contentInsetTop }) {
  if (!isFullscreen || !Number.isFinite(contentInsetTop) || inset(contentInsetTop) <= 0) return undefined;
  const localY = inset(contentInsetTop) / 2;
  return { localY, absoluteY: inset(deviceInsetTop) + localY };
}

function initializeNativeApp(win, app) {
  // Telegram's script also exposes WebApp in a regular browser.
  if ((!app.initData && (!app.platform || app.platform === "unknown")) || initializedApps.has(app)) return;
  initializedApps.add(app);
  const background = win.getComputedStyle(win.document.documentElement)
    .getPropertyValue("--gpoint-background-primary").trim() || "#050607";
  if (app.isVersionAtLeast?.("6.9")) app.setHeaderColor?.(background);
  if (app.isVersionAtLeast?.("6.1")) app.setBackgroundColor?.(background);
  if (app.isVersionAtLeast?.("7.10")) app.setBottomBarColor?.(background);
  if (app.isVersionAtLeast?.("7.7")) app.disableVerticalSwipes?.();
  // Main App launches are already fullscreen; menu WebViews may not be.
  if (["ios", "android", "android_x"].includes(app.platform) && !app.isFullscreen && app.isVersionAtLeast?.("8.0")) {
    try { app.requestFullscreen?.(); } catch { /* Unsupported native request must not block startup. */ }
  }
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
    app = next;
    if (app) for (const event of events) app.onEvent?.(event, schedule);
    if (app) initializeNativeApp(win, app);
  }
  function update() {
    frame = null;
    if (disposed) return;
    attach();
    root.toggleAttribute("data-telegram-fullscreen", app?.isFullscreen === true);
    root.toggleAttribute("data-telegram-webview", Boolean(app?.initData) || ["ios", "android", "android_x"].includes(app?.platform));
    const geometry = resolveViewport({
      innerHeight: win.innerHeight, visualHeight: vv?.height, visualScale: vv?.scale, visualTop: vv?.offsetTop,
      telegramHeight: app?.viewportHeight, stableHeight: app?.viewportStableHeight,
    });
    write("--gpoint-viewport-height", geometry.height);
    write("--gpoint-viewport-stable-height", geometry.stableHeight);
    write("--gpoint-visual-top", geometry.visualTop);
    const headerCenterOffset = resolveNativeHeaderCenterOffset({
      isFullscreen: app?.isFullscreen === true,
      deviceInsetTop: app?.safeAreaInset?.top,
      contentInsetTop: app?.contentSafeAreaInset?.top,
    });
    if (headerCenterOffset === undefined) {
      if (vars.delete("--gpoint-native-header-center-y")) root.style.removeProperty("--gpoint-native-header-center-y");
    } else {
      vars.add("--gpoint-native-header-center-y");
      const next = `${headerCenterOffset.localY}px`;
      if (root.style.getPropertyValue("--gpoint-native-header-center-y") !== next) root.style.setProperty("--gpoint-native-header-center-y", next);
    }
    for (const side of sides) {
      // Preserve distinct device and Telegram UI insets. CSS combines
      // device measurements once and reserves native controls separately.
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
    root.removeAttribute("data-telegram-fullscreen");
    root.removeAttribute("data-telegram-webview");
    for (const name of vars) root.style.removeProperty(name);
    installations.delete(win);
  }
  installations.set(win, cleanup);
  update();
  return cleanup;
}
