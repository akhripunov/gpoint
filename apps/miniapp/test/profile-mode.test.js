import test from "node:test";
import assert from "node:assert/strict";
import { hasCreatorModeAccess, resolveCreatorModeDisconnect } from "../src/profile-mode.js";

test("Creator mode requires a server-owned creator and a connected Telegram channel", () => {
  assert.equal(hasCreatorModeAccess({ creator: { id: "creator-1" } }, { status: "CONNECTED" }), true);
  assert.equal(hasCreatorModeAccess({ creator: null }, { status: "CONNECTED" }), false);
  assert.equal(hasCreatorModeAccess(null, { status: "CONNECTED" }), false);
  assert.equal(hasCreatorModeAccess({ creator: { id: "creator-1" } }, { status: "DISCONNECTED" }), false);
  assert.equal(hasCreatorModeAccess({ creator: { id: "creator-1" } }, null), false);
  assert.equal(hasCreatorModeAccess({ creator: { id: "" } }, { status: "CONNECTED" }), false);
});

test("confirmed disconnect is consumed once and permits reconnect and a later disconnect", () => {
  const update = (wasConnected, available, channelConfirmed = true, hasCreator = true, creatorConfirmed = true) =>
    resolveCreatorModeDisconnect({ wasConnected, available, creatorConfirmed, hasCreator, channelConfirmed });
  const initial = update(false, false);
  assert.deepEqual(initial, { wasConnected: false, disconnected: false });
  const connected = update(initial.wasConnected, true);
  assert.deepEqual(connected, { wasConnected: true, disconnected: false });
  assert.deepEqual(update(connected.wasConnected, false, false), { wasConnected: true, disconnected: false });
  const disconnected = update(connected.wasConnected, false);
  assert.deepEqual(disconnected, { wasConnected: false, disconnected: true });
  const reconnect = update(disconnected.wasConnected, false);
  assert.deepEqual(reconnect, { wasConnected: false, disconnected: false });
  const reconnected = update(reconnect.wasConnected, true);
  assert.deepEqual(update(reconnected.wasConnected, false), { wasConnected: false, disconnected: true });
  assert.deepEqual(update(reconnected.wasConnected, false, false, false), { wasConnected: false, disconnected: true });
  assert.deepEqual(update(reconnected.wasConnected, false, false, false, false), { wasConnected: true, disconnected: false });
});
