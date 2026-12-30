import fs from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { requireDesktop } from "../backend/environment.js";
import { connect } from "../backend/bridge.js";
const { cli } = requireDesktop();
const root = fs.mkdtempSync("/tmp/manystride-desktop-");
const home =
  root +
  "/使用者 Mac" +
  (process.argv.includes("--long-home") ? "x".repeat(90) : "");
const socket = home + "/.codex-manystride/desktop.sock";
const codexHome = root + "/Custom Codex";
fs.mkdirSync(home);
fs.mkdirSync(codexHome, { mode: 0o700 });
const desktop = spawn(
  "./backend/desktop-cli",
  [
    "-c",
    "features.code_mode_host=true",
    "app-server",
    "--analytics-default-enabled",
    "-c",
    "features.secret_auth_storage=true",
  ],
  {
    env: {
      ...process.env,
      HOME: home,
      CODEX_HOME: codexHome,
      MANYSTRIDE_TEST_SOCKET: "",
      MANYSTRIDE_BUNDLED_CLI: cli,
    },
    stdio: ["pipe", "pipe", "inherit"],
  },
);
const reader = createInterface({ input: desktop.stdout });
const timer = setTimeout(() => desktop.kill(), 10000);
let second;
try {
  const id = "__codex_initialize__";
  desktop.stdin.write(
    JSON.stringify({
      id,
      method: "initialize",
      params: {
        clientInfo: {
          name: "codex_desktop",
          title: "Codex Desktop",
          version: "1.0.0",
        },
        capabilities: { experimentalApi: true },
      },
    }) + "\n",
  );
  const stream = reader[Symbol.asyncIterator]();
  const first = await stream.next();
  assert.ok(!first.done, "Desktop exited before handshake");
  const msg = JSON.parse(first.value);
  assert.equal(msg.id, id);
  assert.ok(msg.result);
  // Desktop may omit the optional follow-up notification.
  for (let i = 0; i < 60 && !fs.existsSync(socket); i++) await wait(50);
  assert.ok(fs.existsSync(socket), "No shared socket after initialize result");
  second = connect(() => {}, { socket });
  const loaded = await second.call("thread/loaded/list", {});
  assert.ok(Array.isArray(loaded.data));
  console.log("Desktop flags + handshake + second client OK");
} finally {
  clearTimeout(timer);
  second?.close();
  reader.close();
  desktop.kill();
  if (desktop.exitCode === null && desktop.signalCode === null)
    await new Promise((resolve) => desktop.once("exit", resolve));
  fs.rmSync(root, { recursive: true, force: true });
}
