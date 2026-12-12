import test from "node:test";
import assert from "node:assert/strict";
import { resolveViewport, installTelegramViewport } from "../src/telegram-viewport.js";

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
  const app = {viewportHeight:700,viewportStableHeight:700,safeAreaInset:{bottom:34},contentSafeAreaInset:{top:46},
    onEvent:(event,fn)=>{assert.ok(!handlers.has(event));handlers.set(event,fn);},
    offEvent:(event,fn)=>{assert.equal(handlers.get(event),fn);handlers.delete(event);}};
  win.Telegram = {WebApp:app}; doc.dispatchEvent(new Event("DOMContentLoaded"));flush();
  assert.equal(values.get("--gpoint-viewport-height"),"700px");
  assert.equal(values.get("--gpoint-device-inset-bottom"),"34px");
  assert.equal(values.get("--gpoint-content-inset-top"),"46px");
  vv.height=420; vv.dispatchEvent(new Event("resize")); handlers.get("viewportChanged")();
  assert.equal(frames.size,1);flush();
  assert.equal(values.get("--gpoint-viewport-height"),"420px");
  app.contentSafeAreaInset.top=0; handlers.get("contentSafeAreaChanged")(); flush();
  assert.equal(values.get("--gpoint-content-inset-top"),"0px");
  vv.height=844; app.viewportHeight=844; handlers.get("viewportChanged")();flush();
  assert.equal(values.get("--gpoint-viewport-height"),"844px");
  cleanup();assert.equal(handlers.size,0);assert.equal(values.size,0);
  vv.dispatchEvent(new Event("resize"));assert.equal(frames.size,0);
});

function launchFixture(options = {}) {
  const calls = [];
  const handlers = new Map();
  const values = new Map();
  const attrs = new Set();
  const frames = new Set();
  const document = new EventTarget();
  document.documentElement = {
    style: { getPropertyValue: key => values.get(key), setProperty: (key, value) => values.set(key, value), removeProperty: key => values.delete(key) },
    toggleAttribute: (name, enabled) => enabled ? attrs.add(name) : attrs.delete(name),
    removeAttribute: name => attrs.delete(name),
  };
  const app = {
    platform: "ios",
    isVersionAtLeast: () => true,
    onEvent: (event, fn) => handlers.set(event, fn),
    offEvent: event => handlers.delete(event),
    requestFullscreen: () => calls.push("fullscreen"),
    expand: () => calls.push("expand"),
    setHeaderColor: color => calls.push(["header", color]),
    setBackgroundColor: color => calls.push(["background", color]),
    setBottomBarColor: color => calls.push(["bottom", color]),
    ...options,
  };
  const win = Object.assign(new EventTarget(), {
    document, innerHeight: 844, Telegram: { WebApp: app },
    getComputedStyle: () => ({ getPropertyValue: () => " #050607 " }),
    requestAnimationFrame: fn => { frames.add(fn); return fn; },
    cancelAnimationFrame: fn => frames.delete(fn),
  });
  const flush = () => {
    for (const fn of [...frames]) {
      frames.delete(fn);
      fn();
    }
  };
  return { win, app, calls, handlers, values, attrs, flush };
}

test("supported Telegram starts fullscreen once and sets native colors", () => {
  const { win, app, calls, handlers, flush } = launchFixture();
  const cleanup = installTelegramViewport(win);
  assert.equal(installTelegramViewport(win), cleanup);
  assert.deepEqual(calls, [["header", "#050607"], ["background", "#050607"], ["bottom", "#050607"], "fullscreen"]);
  app.isFullscreen = true;
  handlers.get("fullscreenChanged")();
  flush();
  app.isFullscreen = false;
  handlers.get("fullscreenChanged")();
  flush();
  cleanup();
  installTelegramViewport(win)();
  assert.equal(calls.filter(call => call === "fullscreen").length, 1);
});

test("older clients and clients missing requestFullscreen expand", () => {
  for (const options of [{ isVersionAtLeast: () => false }, { requestFullscreen: undefined }]) {
    const { win, calls } = launchFixture(options);
    installTelegramViewport(win)();
    assert.deepEqual(calls.filter(call => typeof call === "string"), ["expand"]);
  }
});

test("already fullscreen skips the request and applies native insets", () => {
  const { win, app, calls, handlers, values, attrs, flush } = launchFixture({
    isFullscreen: true,
    safeAreaInset: { top: 59, bottom: 34 },
    contentSafeAreaInset: { top: 44 },
  });
  const cleanup = installTelegramViewport(win);
  assert.deepEqual(calls.filter(call => typeof call === "string"), []);
  assert.ok(attrs.has("data-telegram-fullscreen"));
  assert.equal(values.get("--gpoint-device-inset-top"), "59px");
  assert.equal(values.get("--gpoint-content-inset-top"), "44px");
  app.contentSafeAreaInset.top = 0;
  handlers.get("contentSafeAreaChanged")();
  flush();
  assert.equal(values.get("--gpoint-content-inset-top"), "0px");
  app.isFullscreen = false;
  handlers.get("fullscreenChanged")();
  flush();
  assert.ok(!attrs.has("data-telegram-fullscreen"));
  cleanup();
});

test("fullscreenFailed falls back once and ignores ALREADY_FULLSCREEN", () => {
  for (const error of ["UNSUPPORTED", "ALREADY_FULLSCREEN"]) {
    const { win, calls, handlers } = launchFixture();
    const cleanup = installTelegramViewport(win);
    const fail = handlers.get("fullscreenFailed");
    fail({ error });
    fail({ error: "UNSUPPORTED" });
    assert.deepEqual(calls.filter(call => typeof call === "string"),
      error === "UNSUPPORTED" ? ["fullscreen", "expand"] : ["fullscreen"]);
    cleanup();
    assert.equal(handlers.size, 0);
  }
});

test("without Mini App launch context the browser makes no native requests", () => {
  for (const sdk of [false, true]) {
    const { win, calls, attrs, values } = launchFixture({ platform: "unknown", initData: "" });
    if (!sdk) delete win.Telegram;
    installTelegramViewport(win)();
    assert.deepEqual(calls, []);
    assert.equal(values.size, 0);
    assert.ok(!attrs.has("data-telegram-fullscreen"));
  }
});

test("native vertical swipe is disabled once when API 7.7 supports it", () => {
  for (const minor of [6, 7]) {
    const { win, calls } = launchFixture({
      isFullscreen: true,
      isVersionAtLeast: required => required === "7.7" && minor >= 7,
      disableVerticalSwipes: () => calls.push("disableVerticalSwipes"),
    });
    installTelegramViewport(win)();
    installTelegramViewport(win)();
    assert.equal(calls.filter(call => call === "disableVerticalSwipes").length, Number(minor >= 7), `API 7.${minor}`);
  }
});
