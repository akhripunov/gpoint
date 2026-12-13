import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = path => readFile(new URL(path, import.meta.url), "utf8");

test("shared GPointAppHeader exposes only the centered logo", async () => {
  const [brand, main] = await Promise.all([
    source("../src/ui/brand.tsx"),
    source("../src/main.tsx"),
  ]);
  assert.doesNotMatch(brand, /left\?: ReactNode|right\?: ReactNode|gpoint-header-left|gpoint-header-right/);
  assert.match(brand, /gpoint-app-header-centered[^]*?gpoint-header-center/);
  assert.doesNotMatch(main, /aria-label="Explore creators"/);
  assert.match(main, /aria-label="Search creators"/);
});

test("Messages omits title headings, keeps its accessible search, and starts 14px below the shared header", async () => {
  const [messages, main, tokens, viewport, styles] = await Promise.all([
    source("../src/messages-ui.tsx"),
    source("../src/main.tsx"),
    source("../src/ui/tokens.css"),
    source("../src/ui/telegram-viewport.css"),
    source("../src/style.css"),
  ]);
  assert.doesNotMatch(messages, /messages-compose|<Plus\b/);
  assert.doesNotMatch(messages, /messages-page-heading|YOUR CONVERSATIONS|<h1>Messages/);
  assert.match(messages, /<section className="messages-inbox" aria-label="Messages">/);
  assert.match(messages, /aria-label="Search messages"/);
  assert.match(main, /aria-label="Search creators"/);
  assert.doesNotMatch(`${tokens}\n${viewport}`, /messages-compose|icon-button/);
  assert.doesNotMatch(`${tokens}\n${styles}`, /messages-page-heading/);
  assert.match(tokens, /\.messages-inbox\{padding-top:14px\}/);
  assert.match(tokens, /\.messages-screen \.messages-search\{height:56px;margin:0 0 18px/);
});

test("all screen headers share one Telegram inset geometry without creator-specific offsets", async () => {
  const [tokens, viewport, styles] = await Promise.all([
    source("../src/ui/tokens.css"),
    source("../src/ui/telegram-viewport.css"),
    source("../src/style.css"),
  ]);
  assert.doesNotMatch(tokens, /\.gpoint-app-header-centered\{[^}]*position:\s*relative/);
  assert.doesNotMatch(tokens, /\.(?:creator-topbar|messages-screen \.topbar)\.gpoint-app-header[^}]*height:/);
  assert.doesNotMatch(styles, /\.model-profile-header\s*\{[^}]*height:/);
  assert.match(viewport, /\.app-shell:not\([^{}]+\) > \.gpoint-app-header\s*\{[^}]*position:\s*sticky;[^}]*top:\s*var\(--gpoint-device-safe-top\)/);
  assert.doesNotMatch(viewport, /\.topbar:not\(\.creator-topbar\)/);
  assert.match(viewport, /\.app-shell\.profile-screen\s*\{\s*overflow:\s*clip;/);
  assert.match(viewport, /\.app-shell:has\(\.creator-messages-active\)\s*\{[^}]*padding:var\(--gpoint-device-safe-top\)/);
  assert.match(viewport, /\.app-shell:has\(\.creator-messages-active\)>\.gpoint-app-header\s*\{[^}]*height:var\(--gpoint-header-control-band\)/);
  assert.match(viewport, /\.app-shell:has\(\.my-ai-test-chat-active\)\s*\{\s*padding-top:\s*var\(--gpoint-device-safe-top\)/);
});
