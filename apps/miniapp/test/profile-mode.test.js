import test from "node:test";
import assert from "node:assert/strict";
import { hasCreatorModeAccess } from "../src/profile-mode.js";

test("Creator mode requires a server-owned creator and a connected Telegram channel", () => {
  assert.equal(hasCreatorModeAccess({ creator: { id: "creator-1" } }, { status: "CONNECTED" }), true);
  assert.equal(hasCreatorModeAccess({ creator: null }, { status: "CONNECTED" }), false);
  assert.equal(hasCreatorModeAccess(null, { status: "CONNECTED" }), false);
  assert.equal(hasCreatorModeAccess({ creator: { id: "creator-1" } }, { status: "DISCONNECTED" }), false);
  assert.equal(hasCreatorModeAccess({ creator: { id: "creator-1" } }, null), false);
  assert.equal(hasCreatorModeAccess({ creator: { id: "" } }, { status: "CONNECTED" }), false);
});
