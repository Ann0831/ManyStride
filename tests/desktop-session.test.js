import test from "node:test";
import assert from "node:assert/strict";
import { desktopSession } from "../backend/desktop-session.js";
import brand from "../shared/brand.json" with { type: "json" };
import { localError } from "../frontend/src/shared/i18n/index.js";
const tick = () => new Promise((r) => setImmediate(r));
test("wait for quit and reopen once, verify then finish", async () => {
  let running = true,
    opened = 0,
    verified = 0;
  const d = desktopSession({
    running: async () => running,
    launch: async () => opened++,
    sleep: tick,
  });
  const start = () =>
    d.begin(
      async () => ++verified === 2,
      () => true,
    );
  const { message } = start();
  assert.ok(message.includes(brand.name));
  assert.equal(
    localError(message),
    `Press ⌘Q to quit ChatGPT. ${brand.name} will reopen it once.`,
  );
  start();
  await tick();
  assert.equal(d.status().phase, "waiting");
  assert.equal(opened, 0);
  running = false;
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(opened, 1);
  assert.equal(verified, 2);
  assert.equal(d.status().phase, "idle");
});
test("do not interrupt an active job or restart after cancel", async () => {
  let opened = 0;
  const d = desktopSession({
    running: async () => false,
    launch: async () => opened++,
    sleep: tick,
  });
  assert.throws(() =>
    d.begin(
      () => false,
      () => false,
    ),
  );
  d.begin(
    () => false,
    () => true,
  );
  d.cancel();
  await tick();
  await tick();
  assert.equal(opened, 0);
});
