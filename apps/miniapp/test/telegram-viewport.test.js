import test from "node:test";
import assert from "node:assert/strict";
import { resolveViewport, resolveNativeHeaderCenterOffset, installTelegramViewport } from "../src/telegram-viewport.js";

test("visible height follows Telegram collapse and keyboard visual viewport", () => {
  assert.equal(resolveViewport({innerHeight:844,telegramHeight:600,stableHeight:844,visualHeight:844}).height,600);
  assert.deepEqual(resolveViewport({innerHeight:844,telegramHeight:844,stableHeight:844,visualHeight:480,visualScale:1}), {height:480,stableHeight:844,visualTop:0});
  assert.equal(resolveViewport({innerHeight:844,telegramHeight:844,visualHeight:844}).height,844);
});
test("browser and invalid native measurements have safe fallback; zoom is not keyboard", () => {
  assert.equal(resolveViewport({innerHeight:800,telegramHeight:0,visualHeight:NaN}).height,800);
  assert.equal(resolveViewport({innerHeight:800,visualHeight:400,visualScale:2}).height,800);
  assert.equal(resolveViewport({innerHeight:800,visualHeight:450,visualScale:1,visualTop:40}).visualTop,40);
});
test("fullscreen logo Y uses device inset plus half the additional Telegram control band", () => {
  assert.deepEqual(resolveNativeHeaderCenterOffset({ isFullscreen:true, deviceInsetTop:0, contentInsetTop:46 }),{localY:23,absoluteY:23});
  assert.deepEqual(resolveNativeHeaderCenterOffset({ isFullscreen:true, deviceInsetTop:59, contentInsetTop:44 }),{localY:22,absoluteY:81});
  assert.equal(resolveNativeHeaderCenterOffset({ isFullscreen:true, deviceInsetTop:59, contentInsetTop:0 }),undefined);
  assert.equal(resolveNativeHeaderCenterOffset({ isFullscreen:false, deviceInsetTop:0, contentInsetTop:46 }),undefined);
});
test("one installation, native events, resize, late SDK, cleanup", () => {
  const values = new Map(), frames = new Map(); let nextFrame = 0;
  const doc = new EventTarget();
  doc.documentElement = {toggleAttribute() {}, removeAttribute() {}, style:{getPropertyValue:k=>values.get(k)??"",setProperty:(k,v)=>values.set(k,v),removeProperty:k=>values.delete(k)}};
  const vv = Object.assign(new EventTarget(), {height:844,scale:1,offsetTop:0});
  const win = Object.assign(new EventTarget(), {document:doc,innerHeight:844,visualViewport:vv,
    requestAnimationFrame:fn=>{frames.set(++nextFrame,fn);return nextFrame;},cancelAnimationFrame:id=>frames.delete(id)});
  function flush() { for (const [id,fn] of [...frames]) {frames.delete(id);fn();} }
  const cleanup = installTelegramViewport(win);
  assert.equal(installTelegramViewport(win),cleanup);
  assert.equal(values.get("--gpoint-viewport-height"),"844px");
  const handlers = new Map();
  const app = {viewportHeight:700,viewportStableHeight:700,isFullscreen:true,safeAreaInset:{top:59,bottom:34},contentSafeAreaInset:{top:44},
    onEvent:(event,fn)=>{assert.ok(!handlers.has(event));handlers.set(event,fn);},
    offEvent:(event,fn)=>{assert.equal(handlers.get(event),fn);handlers.delete(event);}};
  win.Telegram = {WebApp:app}; doc.dispatchEvent(new Event("DOMContentLoaded"));flush();
  assert.equal(values.get("--gpoint-viewport-height"),"700px");
  assert.equal(values.get("--gpoint-device-inset-top"),"59px");
  assert.equal(values.get("--gpoint-device-inset-bottom"),"34px");
  assert.equal(values.get("--gpoint-content-inset-top"),"44px");
  assert.equal(values.get("--gpoint-native-header-center-y"),"22px");
  vv.height=420; vv.dispatchEvent(new Event("resize")); handlers.get("viewportChanged")();
  assert.equal(frames.size,1);flush();
  assert.equal(values.get("--gpoint-viewport-height"),"420px");
  app.contentSafeAreaInset.top=0; handlers.get("contentSafeAreaChanged")(); flush();
  assert.equal(values.get("--gpoint-content-inset-top"),"0px");
  assert.equal(values.has("--gpoint-native-header-center-y"),false);
  vv.height=844; app.viewportHeight=844; handlers.get("viewportChanged")();flush();
  assert.equal(values.get("--gpoint-viewport-height"),"844px");
  cleanup();assert.equal(handlers.size,0);assert.equal(values.size,0);
  vv.dispatchEvent(new Event("resize"));assert.equal(frames.size,0);
});

for (const [platform, isFullscreen, supportedVersions, expected] of [
  ["ios", true, ["6.1", "6.9", "7.7", "7.10", "8.0"], ["header:#050607", "background:#050607", "bottom:#050607", "disableVerticalSwipes"]],
  ["ios", false, ["6.1", "6.9", "7.7", "7.10", "8.0"], ["header:#050607", "background:#050607", "bottom:#050607", "disableVerticalSwipes", "requestFullscreen"]],
  ["android", false, ["6.1", "6.9", "7.7", "7.10", "8.0"], ["header:#050607", "background:#050607", "bottom:#050607", "disableVerticalSwipes", "requestFullscreen"]],
  ["ios", false, ["6.1"], ["background:#050607"]],
  ["tdesktop", false, ["6.1", "6.9", "7.7", "7.10", "8.0"], ["header:#050607", "background:#050607", "bottom:#050607", "disableVerticalSwipes"]],
  ["unknown", false, ["6.1", "6.9", "7.7", "7.10", "8.0"], []],
]) test(`native startup: ${platform}, fullscreen=${isFullscreen}, versions=${supportedVersions.join(",")}`, () => {
  const calls = [];
  const handlers = new Map();
  const document = new EventTarget();
  const attrs = new Set();
  document.documentElement = { toggleAttribute: (name, enabled) => enabled ? attrs.add(name) : attrs.delete(name), removeAttribute: name => attrs.delete(name), style: { getPropertyValue: () => "", setProperty() {}, removeProperty() {} } };
  const app = {
    platform,
    isFullscreen,
    isVersionAtLeast: version => supportedVersions.includes(version),
    setHeaderColor: color => calls.push(`header:${color}`),
    setBackgroundColor: color => calls.push(`background:${color}`),
    setBottomBarColor: color => calls.push(`bottom:${color}`),
    disableVerticalSwipes: () => calls.push("disableVerticalSwipes"),
    requestFullscreen: () => calls.push("requestFullscreen"),
    expand: () => calls.push("expand"),
    safeAreaInset: { top: 59, bottom: 34 },
    contentSafeAreaInset: { top: 44 },
    onEvent: (event, fn) => handlers.set(event, fn),
    offEvent: event => handlers.delete(event),
  };
  const win = Object.assign(new EventTarget(), {
    document, innerHeight: 844, Telegram: { WebApp: app },
    requestAnimationFrame: fn => fn(), cancelAnimationFrame() {},
    getComputedStyle: () => ({ getPropertyValue: name => name === "--gpoint-background-primary" ? " #050607 " : "" }),
  });
  const cleanup = installTelegramViewport(win);
  assert.equal(installTelegramViewport(win), cleanup);
  assert.deepEqual(calls, expected);
  assert.equal(attrs.has("data-telegram-fullscreen"), isFullscreen);
  assert.equal(attrs.has("data-telegram-webview"), ["ios", "android", "android_x"].includes(platform));
  assert.deepEqual([...handlers.keys()], ["viewportChanged", "safeAreaChanged", "contentSafeAreaChanged", "fullscreenChanged", "activated"]);
  cleanup();
  assert.equal(attrs.size, 0);
});


test("fullscreen feed uses shared page scrolling and safe areas", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../src/ui/telegram-viewport.css", import.meta.url), "utf8");
  const tokens = await readFile(new URL("../src/ui/tokens.css", import.meta.url), "utf8");
  const source = await readFile(new URL("../src/main.tsx", import.meta.url), "utf8");
  assert.match(css, /--gpoint-chat-safe-top:\s*calc\(max\([^;]+\+ var\(--gpoint-content-inset-top/);
  assert.match(css, /--gpoint-chat-safe-bottom:\s*calc\(max\([^;]+\+ var\(--gpoint-content-inset-bottom/);
  assert.match(css, /--gpoint-native-control-band:\s*max\(0px, var\(--gpoint-content-inset-top/);
  assert.match(css, /padding-top:\s*var\(--gpoint-device-safe-top\)/);
  assert.match(css, /top:\s*var\(--gpoint-native-header-center-y, 50%\)/);
  assert.match(css, /:root:is\(\[data-telegram-fullscreen\], \[data-telegram-webview\]\) \.app-shell:not\([^{}]+ > main\.page\s*\{[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior-y:\s*contain/);
  assert.match(tokens, /\.gpoint-bottom-nav\s*\{[^}]*position:\s*fixed !important/);
  assert.match(source, /screen === "for-you" \\|\\| screen === "following" \? " feed-screen"/);
});
