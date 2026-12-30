import brand from "../shared/brand.json" with { type: "json" };
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { readConfig } from "../backend/config.js";
import { findDesktop, standaloneCli, wrapper } from "../backend/environment.js";

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "parallel 環境 "));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  function binary(relative, script = "exit 0") {
    const file = path.join(home, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "#!/bin/sh\n" + script + "\n", { mode: 0o755 });
    return file;
  }
  function configure(settings) {
    fs.mkdirSync(path.join(home, ".manystride"), { recursive: true });
    fs.writeFileSync(
      path.join(home, ".manystride/config.json"),
      typeof settings === "string" ? settings : JSON.stringify(settings),
    );
  }
  return { home, binary, configure };
}

test("only the user config supplies settings and the default launch writes nothing", (t) => {
  const { home, configure } = fixture(t);
  const project = path.join(home, "project");
  fs.mkdirSync(path.join(project, ".manystride"), { recursive: true });
  fs.writeFileSync(
    path.join(project, ".manystride/config.json"),
    '{"port":5555}',
  );
  fs.writeFileSync(path.join(project, "config.json"), '{"port":5556}');
  const run = () =>
    execFileSync(process.execPath, [path.resolve("backend/config.js")], {
      cwd: project,
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        CODEX_HOME: project,
        PORT: "6666",
        MANYSTRIDE_PORT: "7777",
      },
      encoding: "utf8",
    }).trim();
  assert.equal(run(), "4387");
  assert.deepEqual(readConfig(home), {
    port: 4387,
    fallbackPorts: [4390, 4391, 4392],
    mockPort: 4388,
    researchPort: 4389,
    chatgptApp: null,
    codexCli: null,
  });
  assert.deepEqual(fs.readdirSync(home), ["project"]);
  configure('\uFEFF{"port":5390,"chatgptApp":null}');
  assert.equal(run(), "5390");
  assert.equal(readConfig(home).mockPort, 4388);
  assert.deepEqual(readConfig(home).fallbackPorts, [4390, 4391, 4392]);
});

test("fallbackPorts accepts a replacement list or an empty array and rejects invalid entries", (t) => {
  const { home, configure } = fixture(t);
  for (const fallbackPorts of [[], [65535, 1, 5401]]) {
    configure({ fallbackPorts });
    assert.deepEqual(readConfig(home).fallbackPorts, fallbackPorts);
  }
  for (const fallbackPorts of [
    null,
    5390,
    "5390,5391",
    {},
    ["5390"],
    [5390, null],
    [false],
    [1.5],
    [0],
    [-1],
    [5390, 65536],
  ]) {
    configure({ fallbackPorts });
    assert.throws(() => readConfig(home), /fallbackPorts.*config\.json/);
  }
});

test("invalid settings are reported before launch", (t) => {
  const { home, configure } = fixture(t);
  for (const input of [
    "{",
    "null",
    "[]",
    "true",
    { unknown: 1 },
    { port: null },
    { mockPort: 0 },
    { researchPort: 65536 },
    { port: 1.5 },
    { port: "1234" },
    { port: 4388 },
    { mockPort: 5200, researchPort: 5200 },
    { chatgptApp: "./ChatGPT.app" },
    { codexCli: "" },
    { codexCli: 1 },
    { codexCli: home + "/cli\0" },
  ]) {
    configure(input);
    assert.throws(() => readConfig(home), /config\.json/);
  }
  configure({ port: 1, mockPort: 65535 });
  assert.equal(readConfig(home).mockPort, 65535);
});

test("direct server launches select the configured workspace and mock ports", async (t) => {
  const { home, configure } = fixture(t);
  for (const [key, ...flags] of [
    ["port"],
    ["mockPort", "--mock"],
    ["researchPort", "--mock", "--research"],
  ]) {
    const listener = createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    const { port } = listener.address();
    await new Promise((resolve) => listener.close(resolve));
    configure({ [key]: port });
    const child = spawn(process.execPath, ["backend/server.js", ...flags], {
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        CODEX_HOME: home,
        PORT: "invalid",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const done = once(child, "exit");
    try {
      const line = await Promise.race([
        once(child.stdout, "data", { signal: AbortSignal.timeout(10000) }),
        done.then(() => {
          throw Error("Workspace stopped during startup");
        }),
      ]);
      const url = line[0].toString().trim();
      assert.equal(url, "http://127.0.0.1:" + port);
      const html = await (await fetch(url)).text();
      assert.equal(html.includes("<body data-mock>"), key !== "port");
    } finally {
      child.kill();
      await done;
    }
  }
});

test("desktop discovery checks executable pairs and supports moved app bundles", (t) => {
  const { home, binary, configure } = fixture(t);
  const roots = [home + "/Incomplete", home + "/Applications"];
  binary("Incomplete/ChatGPT.app/Contents/MacOS/ChatGPT");
  const app = roots[1] + "/ChatGPT.app";
  const executable = fs.realpathSync(
    binary("Applications/ChatGPT.app/Contents/MacOS/ChatGPT"),
  );
  const cli = binary(
    "Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    'echo "$1"',
  );
  const expected = { executable, cli };
  assert.deepEqual(
    findDesktop({ app: "", roots, lookup: () => assert.fail() }),
    expected,
  );
  assert.deepEqual(
    findDesktop({ app: "", roots: [], lookup: () => app }),
    expected,
  );
  assert.equal(
    findDesktop({ app: roots[0] + "/ChatGPT.app", roots }),
    undefined,
  );
  assert.deepEqual(findDesktop({ app }), expected);
  assert.equal(
    standaloneCli({ PATH: "" }, () => expected, null),
    cli,
  );
  if (process.platform === "darwin") {
    configure({ chatgptApp: app });
    const env = {
      HOME: home,
      PATH: "/usr/bin:/bin",
      MANYSTRIDE_NODE: process.execPath,
      PARALLEL_CHATGPT_APP: "/missing",
      MANYSTRIDE_CHATGPT_APP: "/missing",
      PARALLEL_BUNDLED_CLI: binary("unrelated"),
    };
    assert.equal(
      execFileSync(wrapper, ["--version"], { env, encoding: "utf8" }).trim(),
      "--version",
    );
  }
});

test("standalone Codex handles PATH and explicit overrides and rejects recursive wrappers", (t) => {
  const { home, binary, configure } = fixture(t);
  const cli = binary("bin/codex");
  const second = binary("custom/My CLI");
  const env = {
    PATH: home + "/bin",
    CODEX_CLI_PATH: wrapper,
    PARALLEL_CODEX_CLI: second,
    MANYSTRIDE_CODEX_CLI: second,
  };
  assert.equal(standaloneCli(env, undefined, null), cli);
  configure({ codexCli: second });
  assert.equal(
    standaloneCli(env, undefined, readConfig(home).codexCli),
    second,
  );
  assert.throws(() => standaloneCli(env, undefined, wrapper), /codexCli/);
  fs.symlinkSync(wrapper, home + "/codex");
  assert.throws(
    () => standaloneCli({ PATH: home }, () => undefined, null),
    /找不到 Codex/,
  );
});

test(
  "launchers resolve Node from PATH and read only the configured port",
  { skip: process.platform !== "darwin" },
  (t) => {
    const { home, binary, configure } = fixture(t);
    binary("bin/node", 'exec "$TEST_NODE" "$@"');
    binary("old/node", "exit 1");
    const env = {
      HOME: home,
      PATH: home + "/old:" + home + "/bin:/usr/bin:/bin",
      PORT: "06213",
      TEST_NODE: process.execPath,
    };
    const run = (vars) =>
      execFileSync(
        "/bin/zsh",
        [
          "-fc",
          'source ./backend/runtime.zsh && manystride_node && manystride_port && print -r -- "$MANYSTRIDE_NODE,$manystride_listen_port"',
        ],
        { env: vars, encoding: "utf8", stdio: "pipe" },
      ).trim();
    assert.equal(run(env), process.execPath + ",4387");
    assert.equal(
      run({ ...env, PARALLEL_NODE: "/missing" }),
      process.execPath + ",4387",
    );
    configure({ port: 6213 });
    assert.equal(
      run({ ...env, MANYSTRIDE_NODE: process.execPath }),
      process.execPath + ",6213",
    );
    assert.throws(
      () => run({ ...env, MANYSTRIDE_NODE: home + "/missing" }),
      /MANYSTRIDE_NODE/,
    );
    configure({ port: "test" });
    assert.throws(() => run(env), /config\.json/);
  },
);

test(
  "mock launcher reuses its own custom port without desktop dependencies",
  { skip: process.platform !== "darwin" },
  (t) => {
    const { home, configure } = fixture(t);
    const run = (port, node) =>
      execFileSync(
        "/bin/zsh",
        [
          "-fc",
          `
    function curl() { [[ "$*" == *127.0.0.1:$TEST_PORT/* ]] && print '<body data-mock>'; }
    function open() { print "$1"; }
    cd "$HOME" && source "$MOCK_LAUNCHER"
  `,
        ],
        {
          env: {
            HOME: home,
            PATH: "/usr/bin:/bin",
            PORT: "5555",
            TEST_PORT: port,
            MOCK_LAUNCHER: path.resolve(
              "scripts/mock",
              brand.name + "-Mock-macOS.command",
            ),
            MANYSTRIDE_NODE: node,
          },
          encoding: "utf8",
          timeout: 5000,
        },
      );
    assert.equal(run("4388", "/missing").trim(), "http://127.0.0.1:4388/");
    configure({ mockPort: 5353 });
    assert.equal(
      run("5353", process.execPath).trim(),
      "http://127.0.0.1:5353/",
    );
  },
);
