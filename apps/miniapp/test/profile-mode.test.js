import test from "node:test";
import assert from "node:assert/strict";
import { hasCreatorModeAccess } from "../src/profile-mode.js";

test("creator registration persists independently of channel connection", () => {
  const creator = { id: "creator-1" };
  for (const status of ["CONNECTED", "DISCONNECTED", "PENDING"]) {
    assert.equal(hasCreatorModeAccess({ creator, creatorRegistered: true }, { status }), true);
    assert.equal(hasCreatorModeAccess({ creator, creatorRegistered: false }, { status }), false);
  }
  assert.equal(hasCreatorModeAccess({ creator, creatorRegistered: true }), true);
  assert.equal(hasCreatorModeAccess({ creator: null, creatorRegistered: true }), false);
  assert.equal(hasCreatorModeAccess(null), false);
  assert.equal(hasCreatorModeAccess({ creator: { id: "" }, creatorRegistered: true }), false);
});
