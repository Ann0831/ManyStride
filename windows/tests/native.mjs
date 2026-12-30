// Non-destructive Windows acceptance probe. No user messages, file edits or approvals.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { configuration, prepareBridge } from "../launcher/main.mjs";
import {
  findDesktop,
  checkTransport,
  standaloneCli,
} from "../adapters/environment.js";
import { supportsDesktopLinks, system } from "../adapters/system.js";
import { runtimePath } from "../../shared/runtime-paths.js";
import brand from "../../shared/brand.json" with { type: "json" };
import { prepare, previous, root } from "../build/release.mjs";
import { createRequire } from "node:module";

assert.equal(process.platform, "win32", "Run the native checks on Windows");
const base = runtimePath(process.env.LOCALAPPDATA);
const dir = await prepare(base);
assert.equal(await prepare(base), dir);
assert.equal(previous(base), dir);
console.log("Windows release and warm restart OK");
const app = findDesktop();
assert.ok(app, "No desktop app with native CLI detected");
checkTransport(app.cli);
const wrapper = prepareBridge(base, dir);
const env = {
  ...process.env,
  MANYSTRIDE_NODE: process.execPath,
  MANYSTRIDE_BUNDLED_CLI: app.cli,
};
const run = (file, args) =>
  execFileSync(file, args, {
    env,
    windowsHide: true,
    encoding: "utf8",
    timeout: 20000,
  }).trim();
assert.equal(run(wrapper, ["--version"]), run(app.cli, ["--version"]));
console.log("Desktop CLI preflight OK");
const cli = standaloneCli();
run(/\.exe$/i.test(cli) ? cli : process.execPath, [
  ...(/\.exe$/i.test(cli) ? [] : [cli]),
  "login",
  "status",
]);
console.log("CLI login OK");
const target = system(
  `
  $p=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) $env:MANYSTRIDE_LINK
  if (Test-Path -LiteralPath $p) {
    (New-Object -ComObject WScript.Shell).CreateShortcut($p).TargetPath
  }`,
  { MANYSTRIDE_LINK: brand.name + ".lnk" },
);
assert.ok(
  target &&
    fs.existsSync(target) &&
    path.resolve(target).toLowerCase() ===
      path.join(root, brand.name + "-Windows.cmd").toLowerCase(),
  "Missing or stale shortcut",
);
assert.ok(supportsDesktopLinks(), "No codex: URI handler");
console.log("Desktop shortcut and codex: protocol registration OK");
const { url } = configuration([]);
const response = await fetch(url + "/api", {
  method: "POST",
  headers: { Origin: url, "Content-Type": "application/json" },
  body: '{"op":"state"}',
  signal: AbortSignal.timeout(10000),
});
assert.equal(
  response.headers.get("x-manystride-windows"),
  "workspace",
  "Start " + brand.name + "-Windows.cmd and leave it running",
);
assert.ok(response.ok);
const state = await response.json();
assert.equal(
  state.shared,
  true,
  "ManyStride is not attached to the desktop app-server",
);
assert.equal(state.folderPicker, true);
const endpoint = JSON.parse(
  fs.readFileSync(path.join(base, "private", "desktop.json"), "utf8"),
);
const WS = createRequire(path.join(dir, "package.json"))("ws");
const socket = new WS("ws://127.0.0.1:" + endpoint.port + "/", {
  headers: { Authorization: "Bearer " + endpoint.token },
  handshakeTimeout: 4000,
});
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(Error("Desktop connection timeout")),
      10000,
    );
    socket.once("error", reject);
    socket.once("open", () =>
      socket.send(
        JSON.stringify({
          id: 1,
          method: "initialize",
          params: {
            clientInfo: { name: "manystride_windows_check", version: "1" },
          },
        }),
      ),
    );
    socket.on("message", (raw) => {
      const event = JSON.parse(raw);
      if (event.id === 1 && event.result) {
        socket.send(JSON.stringify({ method: "initialized" }));
        socket.send(
          JSON.stringify({ id: 2, method: "thread/loaded/list", params: {} }),
        );
      } else if (event.id === 2 && Array.isArray(event.result?.data)) {
        clearTimeout(timeout);
        resolve();
      } else if (event.error) reject(Error("Desktop rejected probe"));
    });
  });
  console.log("Shared desktop and independent authenticated client OK");
} finally {
  socket.terminate();
}
