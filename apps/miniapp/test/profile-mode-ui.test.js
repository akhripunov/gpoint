import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = path => readFile(new URL(path, import.meta.url), "utf8");

test("profile mode switch uses server access, stays above both existing views, and preserves Profile navigation", async () => {
  const [main, components] = await Promise.all([
    source("../src/main.tsx"),
    source("../src/ui/components.tsx"),
  ]);
  assert.match(main, /queryKey: \["creator-me"\], queryFn: creatorMe, enabled: screen === "account"/);
  assert.match(main, /hasCreatorModeAccess\(creatorAccessQuery.data\)/);
  assert.match(main, /screen === "account" && creatorModeAvailable && <ProfileModeSwitch/);
  assert.ok(main.indexOf("<ProfileModeSwitch") < main.indexOf("<main className={`page"));
  assert.match(main, /const activeNavigation = screen === "profile" \|\| screen === "stars" \|\| screen === "invite-friends" \? "account"/);
  assert.match(main, /const handleBottomNavigation = \(id: string\) => \{[\s\S]*?if \(screen === "account"\) \{[\s\S]*?setAccountView\(\(current\) => \{[\s\S]*?if \(!creatorModeAvailable\) return "profile";[\s\S]*?return current === "creator" \? "profile" : "creator";[\s\S]*?setAccountView\("profile"\);[\s\S]*?navigate\("account"\);/);
  assert.match(main, /<BottomNav active=\{activeNavigation\} onChange=\{handleBottomNavigation\}/);
  assert.match(components, /BaseTabs\.Root className="gpoint-profile-mode-switch"/);
  assert.match(components, /My Profile/);
  assert.match(components, /Creator Dashboard/);
});

test("connected creators do not see a duplicate Become a creator entry, ordinary users retain it", async () => {
  const main = await source("../src/main.tsx");
  assert.match(main, /\{!creatorModeAvailable && <div className="profile-recommendations">/);
  assert.match(main, /<strong>\{tr\("Become a creator"\)\}<\/strong>/);
});

test("channel disconnect does not force creator mode back to profile", async () => {
  const main = await source("../src/main.tsx");
  assert.doesNotMatch(main, /resolveCreatorModeDisconnect|returnToProfileOnDisconnect/);
  assert.match(main, /if \(!q.data\?\.creatorRegistered\) return <CreatorChannelOnboarding/);
});
