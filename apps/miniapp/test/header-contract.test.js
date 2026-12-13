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

test("Messages compose button is removed while Messages and Explore search remain", async () => {
  const [messages, main, tokens, viewport] = await Promise.all([
    source("../src/messages-ui.tsx"),
    source("../src/main.tsx"),
    source("../src/ui/tokens.css"),
    source("../src/ui/telegram-viewport.css"),
  ]);
  assert.doesNotMatch(messages, /messages-compose|<Plus\b/);
  assert.match(messages, /aria-label="Search messages"/);
  assert.match(main, /aria-label="Search creators"/);
  assert.doesNotMatch(`${tokens}\n${viewport}`, /messages-compose|icon-button/);
});
