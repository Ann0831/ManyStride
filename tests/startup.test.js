import brand from "../shared/brand.json" with { type: "json" };
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { findDesktop } from "../backend/environment.js";

test(
  "the macOS launcher restores missing shortcuts without replacing desktop items or blocking startup",
  {
    skip: process.platform !== "darwin",
  },
  (t) => {
    const home = fs.realpathSync(fs.mkdtempSync("/tmp/parallel-launcher-"));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const desktop = home + "/Desktop";
    const file = brand.name + "-macOS.command";
    const shortcut = desktop + "/" + brand.name + ".command";
    const project = home + "/Project folder";
    const launcher = project + "/" + file;
    for (const entry of [
      "backend/runtime.zsh",
      "backend/config.js",
      "shared/brand.json",
      "shared/runtime-paths.js",
      "scripts/mac-shortcut.mjs",
      "scripts/launchers.mjs",
      file,
    ]) {
      const destination = project + "/" + entry;
      fs.mkdirSync(destination.slice(0, destination.lastIndexOf("/")), {
        recursive: true,
      });
      fs.copyFileSync(entry, destination);
    }
    fs.mkdirSync(desktop);

    // Simulate a discovered workspace without contacting the user's real ports.
    // The workspace-port tests exercise discovery with actual HTTP responses.
    fs.writeFileSync(
      project + "/backend/workspace-port.js",
      'import { userConfig } from "./config.js"; console.log(userConfig().port);',
    );
    // FD 3 keeps the test pipe open until the shortcut check finishes.
    function launch(path = launcher, port = "4387") {
      const config = home + "/.manystride/config.json";
      if (port === "4387") fs.rmSync(config, { force: true });
      else {
        fs.mkdirSync(home + "/.manystride", { recursive: true });
        fs.writeFileSync(config, JSON.stringify({ port: Number(port) }));
      }
      const result = execFileSync(
        "/bin/zsh",
        [
          "-fc",
          `unsetopt bgnice
           exec 3>&1
           function curl() { print '{"shared":true}'; }
           function open() { print "opened $1"; }
           source "$1"`,
          "test",
          path,
        ],
        {
          env: {
            ...process.env,
            HOME: home,
            PORT: "wrong",
            MANYSTRIDE_NODE: process.execPath,
          },
          encoding: "utf8",
          timeout: 5000,
        },
      );
      assert.ok(result.includes("opened http://127.0.0.1:" + port + "/"));
      assert.match(result, /已連接桌面服務/);
    }

    const legacy = desktop + "/Parallel.command";
    fs.symlinkSync(project + "/Parallel.command", legacy);
    if (legacy !== shortcut)
      fs.symlinkSync(project + "/" + brand.name + ".command", shortcut);
    launch();
    assert.ok(!fs.existsSync(home + "/.manystride/config.json"));
    assert.equal(fs.readlinkSync(shortcut), launcher);
    assert.deepEqual(fs.readdirSync(desktop), [brand.name + ".command"]);
    if (legacy !== shortcut)
      assert.equal(fs.lstatSync(legacy, { throwIfNoEntry: false }), undefined);
    launch();
    const original = fs.lstatSync(shortcut).ino;
    launch(shortcut, "5612");
    assert.equal(fs.lstatSync(shortcut).ino, original);
    // Even when the existing service is reused, select the copy just opened.
    const other = home + "/Second copy";
    fs.cpSync(project, other, { recursive: true });
    launch(other + "/" + file);
    assert.equal(fs.readlinkSync(shortcut), other + "/" + file);
    launch(launcher);
    assert.equal(fs.readlinkSync(shortcut), launcher);
    fs.unlinkSync(shortcut);
    launch();
    assert.equal(fs.readlinkSync(shortcut), launcher);
    fs.unlinkSync(shortcut);
    fs.writeFileSync(shortcut, "keep");
    launch();
    assert.equal(fs.readFileSync(shortcut, "utf8"), "keep");
    fs.unlinkSync(shortcut);
    fs.symlinkSync("missing", shortcut);
    launch();
    assert.equal(fs.readlinkSync(shortcut), "missing");
    fs.unlinkSync(shortcut);
    fs.mkdirSync(shortcut);
    launch();
    assert.deepEqual(fs.readdirSync(shortcut), []);
    fs.rmdirSync(shortcut);
    fs.chmodSync(desktop, 0o555);
    try {
      launch();
      assert.deepEqual(fs.readdirSync(desktop), []);
    } finally {
      fs.chmodSync(desktop, 0o755);
    }
  },
);

test("Desktop can read the startup policy before opening a shared transport", (t) => {
  const desktop = findDesktop();
  if (!desktop) return t.skip("Requires a local ChatGPT desktop installation");
  const home = fs.mkdtempSync("/tmp/parallel-preflight-");
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = {
    ...process.env,
    CODEX_HOME: home,
    MANYSTRIDE_TEST_SOCKET: home + "/api.sock",
  };
  const args = [
    "-c",
    "features.code_mode_host=true",
    "app-server",
    "--analytics-default-enabled",
    "--print-startup-config",
    "--startup-client-info",
    JSON.stringify({
      name: "codex_desktop",
      title: "Codex Desktop",
      version: "1.0.0",
    }),
  ];
  const preflight = (cli) =>
    JSON.parse(
      execFileSync(cli, args, {
        env,
        timeout: 10000,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  const expected = preflight(desktop.cli);
  assert.deepEqual(preflight("./backend/desktop-cli"), expected);
  assert.deepEqual(preflight("./desktop-cli"), expected);
  assert.equal(fs.existsSync(env.MANYSTRIDE_TEST_SOCKET), false);
});
