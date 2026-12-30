import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import { readConfig } from "../../backend/config.js";
import {
  configuration,
  previousSettings,
  probe,
  workspaceReady,
} from "../launcher/main.mjs";
import { workspaceIcon, shortcut } from "../launcher/shortcut.mjs";
import brand from "../../shared/brand.json" with { type: "json" };
import { standaloneCli } from "../adapters/environment.js";
import { system } from "../adapters/system.js";
import { readEndpoint } from "../desktop/transport.js";
import { adapt } from "../build/adapt.mjs";
import { root, lock } from "../build/release.mjs";
import { fixture } from "./fixture.mjs";

test("Windows launch flags, isolated ports and shortcut", (t) => {
  const home = fs.mkdtempSync(path.join(tmpdir(), "manystride-config-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const defaults = readConfig(home);
  assert.equal(configuration([], defaults).port, "4387");
  assert.equal(configuration(["--mock"], defaults).port, "4388");
  assert.equal(configuration(["--research"], defaults).port, "4389");
  const settings = {
    port: 5400,
    mockPort: 5401,
    researchPort: 5402,
    chatgptApp: "D:/Tools/ChatGPT.exe",
  };
  assert.equal(configuration([], settings).port, "5400");
  assert.equal(configuration(["--mock"], settings).port, "5401");
  assert.equal(configuration(["--research"], settings).port, "5402");
  const old = previousSettings("5400", "D:/Tools/codex.exe", settings);
  assert.equal(old.PORT, "5400");
  assert.equal(old.MANYSTRIDE_CHATGPT_APP, settings.chatgptApp);
  assert.equal(old.PARALLEL_CODEX_CLI, "D:/Tools/codex.exe");
  assert.equal(old.PARALLEL_TEST_SOCKET, "");
  const ico = workspaceIcon();
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt32LE(14) + 22, ico.length);
  for (const file of [
    brand.name + "-Windows.cmd",
    "scripts/mock/" + brand.name + "-Mock-Windows.cmd",
  ]) {
    const cmd = fs.readFileSync(path.join(root, file), "utf8");
    const relativeRoot = path.win32.relative(path.win32.dirname(file), ".");
    assert.ok(cmd.includes('pushd "%~dp0' + relativeRoot + '"'));
    assert.equal(cmd.includes(" --mock "), file.startsWith("scripts/mock/"));
    assert.match(
      cmd,
      /call windows\\launcher\\runtime.cmd \|\| goto setup_failed/,
    );
    assert.match(cmd, /ChatGPT or Codex/);
    assert.match(cmd, /nodejs.org\/en\/download/);
    assert.doesNotMatch(cmd, /(?:setx|powershell|ExecutionPolicy|%\\* )/i);
  }
});
test("Windows shortcuts and staged instructions use the branded launcher", (t) => {
  const base = fs.mkdtempSync(path.join(tmpdir(), "shortcut-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(path.join(base, "cache"));
  let options;
  shortcut(base, root, (_script, env) => {
    options = env;
  });
  assert.equal(
    options.MANYSTRIDE_TARGET,
    path.join(root, brand.name + "-Windows.cmd"),
  );
  assert.equal(options.MANYSTRIDE_LINK_NAME, brand.name);
  assert.equal(options.MANYSTRIDE_LAUNCHER_SUFFIX, "-Windows.cmd");
  assert.ok(fs.existsSync(options.MANYSTRIDE_ICON));
  const previous = JSON.parse(options.MANYSTRIDE_OLD_NAMES);
  assert.ok(!previous.includes(brand.name));
  if (brand.name !== "Parallel") assert.ok(previous.includes("Parallel"));
  for (const [file, expression] of [
    ["backend/server.js", "${brand.name}"],
    ["frontend/src/shared/i18n/catalog.json", "{appName}"],
    ["frontend/src/events/handlers/workspaceHandlers.js", "{appName}"],
  ]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    const staged = adapt(file, source);
    assert.ok(source.includes(expression + "-macOS.command"), file);
    assert.ok(staged.includes(expression + "-Windows.cmd"), file);
    assert.ok(
      !staged.includes("-macOS.command") &&
        !staged.includes("-Windows.command"),
      file,
    );
  }
});

test(
  "Windows switches managed shortcuts between installations and preserves custom links",
  { skip: process.platform !== "win32" },
  (t) => {
    const base = fs.mkdtempSync(path.join(tmpdir(), "shortcut-"));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    fs.mkdirSync(path.join(base, "cache"));
    const desktop = path.join(base, "Test Desktop");
    fs.mkdirSync(desktop);
    const link = path.join(desktop, brand.name + ".lnk");
    const target = (dir) => path.join(dir, brand.name + "-Windows.cmd");
    const first = path.join(base, "First");
    const second = path.join(base, "第二份 & test");
    for (const dir of [first, second]) {
      fs.mkdirSync(path.join(dir, "shared"), { recursive: true });
      fs.writeFileSync(
        path.join(dir, "shared/brand.json"),
        JSON.stringify(brand),
      );
      fs.writeFileSync(target(dir), "@echo off\r\n");
    }
    function launch(dir) {
      shortcut(base, dir, (script, env) => {
        const isolated = script.replace(
          "[Environment]::GetFolderPath('DesktopDirectory')",
          "$env:TEST_DESKTOP",
        );
        assert.notEqual(isolated, script);
        system(isolated, { ...env, TEST_DESKTOP: desktop });
      });
    }
    const inspect = (action) =>
      system(
        "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:TEST_LINK); " +
          action,
        { TEST_LINK: link },
      );
    for (const dir of [first, second, first]) {
      launch(dir);
      assert.equal(inspect("$s.TargetPath"), target(dir));
      assert.equal(inspect("$s.WorkingDirectory"), dir);
    }
    fs.unlinkSync(target(first));
    launch(second);
    assert.equal(inspect("$s.TargetPath"), target(second));
    fs.writeFileSync(target(first), "@echo off\r\n");
    inspect("$s.Arguments='--previous'; $s.Save()");
    launch(first);
    assert.equal(inspect("$s.TargetPath"), target(second));
    assert.equal(inspect("$s.Arguments"), "--previous");
  },
);

test("Windows bootstrap checks the pinned archive before extraction and stays local", () => {
  const cmd = fs.readFileSync(
    path.join(root, "windows/launcher/runtime.cmd"),
    "utf8",
  );
  assert.match(cmd, /%LOCALAPPDATA%\\ManyStride\\node/);
  assert.match(cmd, /%LOCALAPPDATA%\\Parallel\\node/);
  assert.doesNotMatch(cmd, /PARALLEL_NODE/);
  assert.match(cmd, /https:\/\/nodejs\.org\/dist\/v24\.24\.0\/%release%\.zip/);
  assert.match(cmd, /expected=[a-f0-9]{64}/);
  const steps = [
    "curl.exe",
    "certutil.exe",
    "findstr.exe",
    "tar.exe",
    'ren "%stage%"',
  ];
  let last = -1;
  for (const step of steps) {
    const pos = cmd.indexOf(step);
    assert.ok(pos > last, step);
    last = pos;
  }
  assert.match(cmd, /findstr\.exe"[^\n]+%expected%[^\n]+\|\| \(/);
  assert.match(cmd, /--strip-components 1/);
  assert.doesNotMatch(cmd, /setx|runas|ExecutionPolicy|--insecure/i);
});
test("platform transforms fail on missing or ambiguous hooks", () => {
  for (const src of ["", "import { endpoint } import { endpoint }"])
    assert.throws(() => adapt("backend/server.js", src), /mismatch/);
});
test("per-port lock serializes two launchers, stale malformed endpoint is rejected", async (t) => {
  const base = fs.mkdtempSync(path.join(tmpdir(), "parallel-lock-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const events = [];
  await Promise.all(
    [1, 2].map((n) =>
      lock(base, "same", async () => {
        events.push(n);
        await delay(25);
        events.push(n);
      }),
    ),
  );
  assert.deepEqual(events, [1, 1, 2, 2]);
  const file = path.join(base, "test.json");
  fs.writeFileSync(
    file,
    JSON.stringify({ port: "443/", owner: process.pid, token: "0".repeat(64) }),
  );
  assert.throws(() => readEndpoint(file));
  const dir = path.join(base, "npm space 中文");
  fs.mkdirSync(dir);
  const pkg = path.join(dir, "node_modules", "@openai", "codex", "bin");
  fs.mkdirSync(pkg, { recursive: true });
  const shim = path.join(pkg, "codex.js");
  fs.writeFileSync(shim, "");
  assert.equal(standaloneCli({ PATH: dir }, undefined, null), shim);
  const exe = path.join(dir, "codex.exe");
  fs.writeFileSync(exe, "");
  assert.equal(standaloneCli({ Path: dir }, undefined, null), exe);
  const env = {
    PATH: dir,
    PARALLEL_CODEX_CLI: shim,
    MANYSTRIDE_CODEX_CLI: shim,
  };
  assert.equal(standaloneCli(env, undefined, null), exe);
  assert.equal(standaloneCli(env, undefined, shim), shim);
  assert.throws(
    () => standaloneCli(env, undefined, "relative.exe"),
    /codexCli/,
  );
});
test("staged Windows release", async (t) => {
  const { base, dir, load, clean } = fixture();
  t.after(clean);
  await t.test(
    "workspace IPC reports the fallback and reuses the running release",
    async (t) => {
      const home = path.join(base, "workspace launch");
      fs.mkdirSync(path.join(home, ".manystride"), { recursive: true });
      const busy = http.createServer((_req, res) => res.end("other service"));
      busy.listen(0, "127.0.0.1");
      await once(busy, "listening");
      t.after(() => busy.close());
      const port = busy.address().port;
      const candidate = http.createServer().listen(0, "127.0.0.1");
      await once(candidate, "listening");
      const fallback = candidate.address().port;
      await new Promise((resolve) => candidate.close(resolve));
      fs.writeFileSync(
        path.join(home, ".manystride/config.json"),
        JSON.stringify({ port, fallbackPorts: [fallback] }),
      );
      async function launch() {
        const config = configuration([], readConfig(home));
        const child = spawn(process.execPath, ["backend/server.js"], {
          cwd: dir,
          stdio: ["ignore", "pipe", "inherit", "ipc"],
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            CODEX_HOME: path.join(home, ".codex"),
            MANYSTRIDE_LAUNCHED: "1",
          },
        });
        const done = once(child, "exit").then(([code]) => code);
        t.after(async () => {
          if (child.connected) child.send("shutdown");
          await done;
        });
        const reused = await workspaceReady(child, done, config);
        return { config, reused, done };
      }
      const first = await launch();
      assert.equal(first.reused, false);
      assert.equal(first.config.port, String(fallback));
      assert.equal(first.config.url, "http://127.0.0.1:" + fallback);
      const second = await launch();
      assert.equal(second.reused, true);
      assert.equal(await second.done, 0);
      assert.equal(second.config.url, first.config.url);
      assert.equal(await probe(first.config), true);
    },
  );
  await t.test("launcher and staged adapters read the same user file", () => {
    const home = path.join(base, "user home");
    fs.mkdirSync(path.join(home, ".manystride"), { recursive: true });
    const chatgptApp = path.join(home, "ChatGPT.exe");
    const codexCli = path.join(home, "codex.exe");
    for (const file of [chatgptApp, codexCli]) fs.writeFileSync(file, "");
    fs.writeFileSync(
      path.join(home, ".manystride/config.json"),
      JSON.stringify({ chatgptApp, codexCli, port: 5590 }),
    );
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      PORT: "5555",
      PARALLEL_CODEX_CLI: "wrong",
      MANYSTRIDE_CHATGPT_APP: "wrong",
    };
    const run = (cwd, script) =>
      JSON.parse(
        execFileSync(process.execPath, ["--input-type=module", "-e", script], {
          cwd,
          env,
          encoding: "utf8",
        }),
      );
    assert.equal(
      run(
        root,
        `
      import { configuration } from "./windows/launcher/main.mjs";
      console.log(JSON.stringify(configuration([]).port));
    `,
      ),
      "5590",
    );
    assert.deepEqual(
      run(
        dir,
        `
      import { requireDesktop, standaloneCli } from "./backend/environment.js";
      console.log(JSON.stringify([requireDesktop(), standaloneCli()]));
    `,
      ),
      [{ executable: chatgptApp, cli: codexCli }, codexCli],
    );
  });
  await t.test(
    "generated modules parse and reuse existing UI action tests",
    () => {
      const backend = path.join(dir, "backend");
      assert.equal(
        fs.readFileSync(path.join(dir, "VERSION"), "utf8"),
        fs.readFileSync(path.join(root, "VERSION"), "utf8"),
      );
      for (const file of fs
        .readdirSync(backend)
        .filter((f) => f.endsWith(".js")))
        execFileSync(process.execPath, ["--check", path.join(backend, file)]);
      fs.mkdirSync(path.join(dir, "tests"));
      fs.copyFileSync(
        path.join(root, "tests", "frontend-actions.test.js"),
        path.join(dir, "tests", "frontend-actions.test.js"),
      );
      const env = { ...process.env };
      delete env.NODE_TEST_CONTEXT;
      const report = execFileSync(
        process.execPath,
        ["--test", "--test-reporter=tap", "tests/frontend-actions.test.js"],
        { cwd: dir, env, encoding: "utf8" },
      );
      assert.match(report, /# pass [1-9]\d*\b/);
      assert.match(report, /# fail 0\b/);
      assert.match(report, /# skipped 0\b/);
    },
  );
  await t.test(
    "project names, edited files, Unicode citations, media and shortcuts",
    async () => {
      const { projectKey, projectName } = await load(
        "frontend/src/shared/projects.js",
      );
      const { editedFiles } = await load("frontend/src/shared/activity.js");
      const { md } = await load("frontend/src/shared/markdown/render.js");
      const folder = "D:\\計畫 #1\\a b";
      assert.equal(projectKey("d:/計畫 #1/a b/"), folder);
      assert.equal(projectName(folder), "a b");
      assert.equal(projectKey("D:\\"), "D:\\");
      assert.equal(projectKey("/Studio/test/"), "/Studio/test");
      assert.deepEqual(
        editedFiles(
          [
            {
              type: "fileChange",
              changes: [{ path: "d:\\計畫 #1\\a b\\src\\a.js" }],
            },
          ],
          folder,
        ),
        ["src/a.js"],
      );
      assert.match(
        md.render(':codex-file-citation{path="' + folder + '\\chart.png"}'),
        /file:\/\/\/D:\/%E8%A8%88%E7%95%AB%20%231\/a%20b\/chart.png/,
      );
      assert.match(
        md.render("[report](<C:\\foo bar\\report.pptx>)"),
        /data-presentation="file:\/\/\/C:\/foo%20bar\/report.pptx"/,
      );
      assert.match(
        md.render("![img](C:\\foo\\report.png)"),
        /data-image="file:\/\/\/C:\/foo\/report.png"/,
      );
      assert.doesNotMatch(
        fs.readFileSync(path.join(dir, "frontend/index.html"), "utf8"),
        /⌘/,
      );
    },
  );
  await t.test(
    "project links never delete foreign targets and roll back",
    async () => {
      const { projectSkillLinks, transaction } = await load(
        "backend/project-skill-links.js",
      );
      const home = fs.realpathSync(base);
      const project = path.join(home, "project"),
        source = path.join(home, "skill");
      fs.mkdirSync(project);
      fs.mkdirSync(source);
      const links = projectSkillLinks(home);
      const change = (before, after) =>
        transaction((defer) => links.changeLinks(source, before, after, defer));
      change([], [project]);
      assert.equal(links.linked(project, source), true);
      assert.throws(() =>
        transaction((defer) => {
          links.changeLinks(source, [project], [], defer);
          throw Error("undo");
        }),
      );
      assert.equal(links.linked(project, source), true);
      change([project], []);
      assert.ok(fs.existsSync(source));
      const foreign = path.join(project, ".agents", "skills", "skill");
      fs.mkdirSync(foreign);
      assert.throws(() => change([project], []));
      assert.ok(fs.existsSync(foreign));
    },
  );
  await t.test("project document access rejects escapes", async () => {
    const { readText } = await load("backend/local-html.js");
    const project = path.join(base, "project");
    fs.writeFileSync(path.join(project, "hello.md"), "safe");
    fs.writeFileSync(path.join(base, "secret.md"), "outside");
    const thread = {
      cwd: project,
      turns: [
        {
          items: [
            {
              type: "agentMessage",
              text: "[hello](hello.md) [outside](../secret.md)",
            },
          ],
        },
      ],
    };
    assert.equal((await readText(thread, "hello.md")).text, "safe");
    await assert.rejects(readText(thread, "../secret.md"));
  });
  for (const research of [false, true])
    await t.test(
      "local-only mock " + (research ? "research" : "regular"),
      async () => {
        const child = spawn(
          process.execPath,
          [
            "backend/server.js",
            "--port=0",
            "--mock",
            ...(research ? ["--research"] : []),
          ],
          {
            cwd: dir,
            env: {
              ...process.env,
              PORT: "unrelated",
              MANYSTRIDE_LAUNCHED: "1",
              MANYSTRIDE_CODEX_CLI: "invalid",
            },
            stdio: ["ignore", "pipe", "inherit", "ipc"],
          },
        );
        const done = once(child, "exit");
        try {
          const url = (await once(child.stdout, "data"))[0].toString().trim();
          assert.equal(
            await probe({ url, mode: research ? "research" : "mock" }),
            true,
          );
          await assert.rejects(probe({ url, mode: "workspace" }), /occupied/);
          const page = await fetch(url);
          assert.equal(
            page.headers.get("x-manystride-windows"),
            research ? "research" : "mock",
          );
          assert.match(await page.text(), /<body data-mock>/);
          const api = async (op, origin = url) =>
            fetch(url + "/api", {
              method: "POST",
              headers: { origin, "content-type": "application/json" },
              body: JSON.stringify({ op, mock: true }),
            });
          assert.equal((await api("state", "http://example.org")).status, 403);
          assert.ok((await (await api("list")).json()).data.length);
        } finally {
          if (child.connected) child.send("shutdown");
          assert.equal((await done)[0], 0);
        }
      },
    );
});
