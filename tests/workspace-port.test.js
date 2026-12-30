import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn, execFile } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { readConfig } from "../backend/config.js";
import {
  bindWorkspace,
  findWorkspace,
  workspacePorts,
  rememberWindowsWorkspace,
} from "../backend/workspace-port.js";
import { testEnv, preferencesAt } from "./preferences-fixture.js";
import brand from "../shared/brand.json" with { type: "json" };

function config(home, settings) {
  fs.mkdirSync(path.join(home, ".manystride"), { recursive: true });
  fs.writeFileSync(
    path.join(home, ".manystride/config.json"),
    JSON.stringify(settings),
  );
  return readConfig(home);
}

async function occupy(
  t,
  port = 0,
  reply = (_req, res) => res.end("Another application"),
) {
  const server = http.createServer(reply);
  const close = () =>
    server.listening && new Promise((resolve) => server.close(resolve));
  t.after(close);
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return { port: server.address().port, close };
}

async function start(t, env, ...flags) {
  const child = spawn(process.execPath, ["backend/server.js", ...flags], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const done = once(child, "exit").then(([code]) => code);
  const stop = async () => {
    if (child.exitCode === null && !child.signalCode) child.kill();
    return done;
  };
  t.after(stop);
  const result = await Promise.race([
    once(child.stdout, "data", { signal: AbortSignal.timeout(10000) }),
    done,
  ]);
  assert.ok(Array.isArray(result), "workspace exited before reporting a URL");
  const url = String(result[0]).trim();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  return { url, port: Number(new URL(url).port), stop, done };
}

test("workspace prefers the configured port, skips both mock ports and deduplicates fallbacks", (t) => {
  const { HOME } = testEnv(t);
  assert.deepEqual(workspacePorts(readConfig(HOME)), [4387, 4390, 4391, 4392]);
  assert.deepEqual(
    workspacePorts(
      config(HOME, { port: 4392, mockPort: 4390, researchPort: 5391 }),
    ),
    [4392, 4391],
  );
  assert.deepEqual(
    workspacePorts(
      config(HOME, { port: 5390, mockPort: 4392, researchPort: 4391 }),
    ),
    [5390, 4390],
  );
  assert.deepEqual(
    workspacePorts(
      config(HOME, {
        port: 5400,
        mockPort: 5401,
        researchPort: 5402,
        fallbackPorts: [5401, 5405, 5400, 5403, 5405, 5402, 5404],
      }),
    ),
    [5400, 5405, 5403, 5404],
  );
  assert.deepEqual(workspacePorts(config(HOME, { fallbackPorts: [] })), [4387]);
});

test("discovery without a saved URL checks custom fallbacks in order, including later batches", async (t) => {
  const { HOME } = testEnv(t);
  const port = (await occupy(t)).port;
  const busy = [];
  for (let i = 0; i < 8; i++) busy.push((await occupy(t)).port);
  const workspace = (_req, res) => {
    res.setHeader("X-ManyStride-Mode", "workspace");
    res.end("<html data-manystride-workspace>");
  };
  const first = (await occupy(t, 0, workspace)).port;
  const second = (await occupy(t, 0, workspace)).port;
  const discover = (fallbackPorts) =>
    findWorkspace(config(HOME, { port, fallbackPorts }), HOME);
  assert.equal(await discover([...busy, first, second]), first);
  assert.equal(await discover([second, first]), second);
  assert.equal(await discover([]), undefined);
});

test("legacy workspace pages are recognized only on the preferred port and obsolete assets prompt a restart", async (t) => {
  const { HOME } = testEnv(t);
  let html;
  const legacy = await occupy(t, 0, (_req, res) => res.end(html));
  const settings = config(HOME, { port: legacy.port, fallbackPorts: [] });
  for (const page of [
    '<html lang="en" data-parallel-workspace>',
    "<html data-manystride-workspace>",
    "Parallel · Codex",
    '<title>Old · Workspace</title><a id="skillNav">',
  ]) {
    html = page;
    assert.equal(await findWorkspace(settings, HOME), legacy.port);
  }
  html = '<html data-parallel-workspace><script src="/frontend/bootstrap.js">';
  await assert.rejects(findWorkspace(settings, HOME), /舊版工作區/);
});

test("a busy port triggers fallback, reuse after it clears, then return to primary on restart", async (t) => {
  const env = testEnv(t);
  const seen = [];
  const busy = await occupy(t, 0, (req, res) => {
    seen.push([req.method, req.url]);
    res.writeHead(302, { Location: "/never-follow" }).end();
  });
  const occupied = await occupy(t);
  const fallback = await occupy(t);
  const settings = config(env.HOME, {
    port: busy.port,
    fallbackPorts: [occupied.port, fallback.port],
  });
  await fallback.close();
  const first = await start(t, env);
  assert.equal(first.port, fallback.port);
  // Never edit a workspace that belongs to an unrelated server.
  const hint = JSON.parse(
    fs.readFileSync(
      path.join(env.HOME, ".manystride/run/workspace.json"),
      "utf8",
    ),
  );
  assert.equal(hint.port, first.port);
  assert.equal(
    (await fetch(first.url)).headers.get("x-manystride-instance"),
    hint.instance,
  );
  await preferencesAt(first.url, { projects: ["/B", "/A"], language: "ja" });
  const wrongOrigin = await fetch(first.url + "/api", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://127.0.0.1:" + busy.port,
    },
    body: JSON.stringify({ op: "preferences/read" }),
  });
  assert.equal(wrongOrigin.status, 403);
  assert.ok(seen.length);
  assert.ok(seen.every(([method, url]) => method === "GET" && url === "/"));
  await occupied.close();
  await busy.close();
  const second = await start(t, env);
  assert.equal(second.url, first.url);
  assert.equal(await second.done, 0);
  await assert.rejects(
    promisify(execFile)(process.execPath, ["backend/server.js", "--shared"], {
      env,
      timeout: 5000,
    }),
    /工作區已啟動/,
  );
  assert.equal(await findWorkspace(settings, env.HOME), first.port);
  assert.equal(await first.stop(), 0);
  const restarted = await start(t, env);
  assert.equal(restarted.port, busy.port);
  assert.deepEqual(await preferencesAt(restarted.url), {
    projects: ["/B", "/A"],
    language: "ja",
  });
  assert.deepEqual(readConfig(env.HOME), settings);
});

test("concurrent launches share an OS port, stale hints and mocks never become workspaces", async (t) => {
  const env = testEnv(t);
  const primary = await occupy(t, 0, (_req, res) =>
    res.end("<html data-manystride-workspace><body data-mock>"),
  );
  const fallbackPorts = [];
  for (let i = 0; i < 3; i++) {
    const busy = await occupy(t, 0, (_req, res) =>
      res.end("<html data-manystride-workspace>"),
    );
    fallbackPorts.push(busy.port);
  }
  const settings = config(env.HOME, { port: primary.port, fallbackPorts });
  const [one, two] = await Promise.all([start(t, env), start(t, env)]);
  assert.equal(one.url, two.url);
  assert.ok(![...workspacePorts(settings), 4388, 4389].includes(one.port));
  const success = await Promise.race([
    one.done,
    two.done,
    duplicateTimeout(3500),
  ]);
  assert.equal(success, 0);
  assert.equal(await findWorkspace(settings, env.HOME), one.port);
  const third = await start(t, env);
  assert.equal(third.url, one.url);
  assert.equal(await third.done, 0);
  await Promise.all([one.stop(), two.stop()]);
  await occupy(t, one.port, (_req, res) =>
    res.end("<html data-manystride-workspace>"),
  );
  assert.equal(await findWorkspace(settings, env.HOME), undefined);
  const other = await start(t, env, "--port=0");
  assert.notEqual(other.port, one.port);
  assert.equal(await findWorkspace(settings, env.HOME), undefined);
});

function duplicateTimeout(ms) {
  return once(AbortSignal.timeout(ms), "abort").then(() => {
    throw Error("Duplicate workspace did not exit");
  });
}

test("only a verified Windows workspace can reuse the port of an older cached release", async (t) => {
  const { HOME } = testEnv(t);
  const settings = config(HOME, {
    port: (await occupy(t)).port,
    fallbackPorts: [],
  });
  let mode = "mock";
  const legacy = await occupy(t, 0, (_req, res) => {
    res.setHeader("X-Parallel-Windows", mode);
    res.end("<html data-parallel-workspace>");
  });
  await rememberWindowsWorkspace(legacy.port, process.pid, HOME);
  assert.notEqual(await findWorkspace(settings, HOME), legacy.port);
  mode = "workspace";
  assert.equal(await findWorkspace(settings, HOME), legacy.port);
  const newSettings = { ...settings, mockPort: legacy.port };
  assert.notEqual(await findWorkspace(newSettings, HOME), legacy.port);
});

test("OS allocation avoids a custom mock port and unexpected bind errors propagate", async () => {
  const { EventEmitter } = await import("node:events");
  const server = new EventEmitter();
  const attempts = [];
  const assigned = [50001, 50002, 50003];
  let port;
  server.listen = (requested, host) => {
    assert.equal(host, "127.0.0.1");
    attempts.push(requested);
    port = requested || assigned.shift();
    queueMicrotask(() =>
      requested
        ? server.emit("error", Object.assign(Error(), { code: "EACCES" }))
        : server.emit("listening"),
    );
  };
  server.address = () => ({ port });
  server.close = (fn) => fn();
  const settings = { port: 5390, mockPort: 50001, researchPort: 50002 };
  assert.equal(await bindWorkspace(server, settings), 50003);
  assert.deepEqual(attempts, [5390, 4390, 4391, 4392, 0, 0, 0]);
  attempts.length = 0;
  assigned.push(50004);
  assert.equal(
    await bindWorkspace(server, { ...settings, fallbackPorts: [] }),
    50004,
  );
  assert.deepEqual(attempts, [5390, 0]);
  server.listen = () => {
    throw Error("unexpected");
  };
  await assert.rejects(bindWorkspace(server, settings), /unexpected/);
});

test(
  "macOS opens the reported fallback URL and reuses it on the second click",
  { skip: process.platform !== "darwin", timeout: 20000 },
  async (t) => {
    const env = testEnv(t);
    const busy = await occupy(t);
    const fallback = await occupy(t);
    config(env.HOME, { port: busy.port, fallbackPorts: [fallback.port] });
    await fallback.close();
    const dir = path.join(env.HOME, "Launcher copy");
    fs.mkdirSync(path.join(dir, "backend"), { recursive: true });
    fs.mkdirSync(path.join(dir, "scripts"));
    const file = brand.name + "-macOS.command";
    for (const source of [
      file,
      "package.json",
      "backend/config.js",
      "backend/workspace-port.js",
      "backend/private-files.js",
      "backend/runtime.zsh",
    ])
      fs.copyFileSync(source, path.join(dir, source));
    // Keep the real launcher, port negotiation and backend. Stub desktop and
    // browser integration so this test never opens an app or uses real Codex.
    fs.symlinkSync(
      path.resolve("backend/server.js"),
      path.join(dir, "backend/server.js"),
    );
    fs.writeFileSync(path.join(dir, "backend/desktop-session.js"), "");
    fs.writeFileSync(path.join(dir, "scripts/mac-shortcut.mjs"), "");
    fs.appendFileSync(
      path.join(dir, "backend/runtime.zsh"),
      "\nfunction manystride_prepare() { return 0; }\n",
    );
    const shell = `unsetopt bgnice
    function curl() { print '{"shared":true}'; }
    function open() {
      print "opened $1"
      if [[ -n "$pid" ]]; then
        /bin/zsh -fc 'function open() { print "reopened $1"; }; function curl() { print "{}"; }; source "$1"' again "$launcher" || return 1
        kill "$pid"
      fi
    }
    source "$1"`;
    const { stdout } = await promisify(execFile)(
      "/bin/zsh",
      ["-fc", shell, "first", path.join(dir, file)],
      {
        env: { ...env, MANYSTRIDE_NODE: process.execPath },
        timeout: 15000,
      },
    );
    const url = "http://127.0.0.1:" + fallback.port + "/";
    assert.ok(stdout.split("\n").includes("opened " + url));
    assert.ok(stdout.split("\n").includes("reopened " + url));
  },
);
