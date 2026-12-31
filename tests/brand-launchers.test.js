import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { launcherName, root } from "../scripts/launchers.mjs";
import { syncShortcut } from "../scripts/mac-shortcut.mjs";
import { syncBrand } from "../scripts/sync-brand.mjs";

function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), "workspace brand "));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const folder of [
    "macos",
    "windows",
    "scripts/mock",
    "shared",
    "docs",
    "Desktop",
  ])
    fs.mkdirSync(join(dir, folder), { recursive: true });
  for (const file of [
    launcherName() + "-Windows.cmd",
    launcherName() + "-macOS.command",
    "scripts/mock/" + launcherName() + "-Mock-Windows.cmd",
    "scripts/mock/" + launcherName() + "-Mock-macOS.command",
    "shared/brand.json",
    "shared/runtime-paths.js",
    "scripts/sync-brand.mjs",
    "scripts/launchers.mjs",
    "scripts/mac-shortcut.mjs",
    "README.md",
    "README.zh-TW.md",
    "macos/README.md",
    "macos/README.zh-TW.md",
    "windows/README.md",
    "windows/README.zh-TW.md",
    "scripts/mock/USAGE.md",
    "docs/guide.md",
    "docs/guide.zh-TW.md",
    "docs/parallel-features.zh-TW.md",
  ])
    fs.copyFileSync(join(root, file), join(dir, file));
  return dir;
}

test("published launchers match the name, preserve flags and are ready to double-click", () => {
  const name = launcherName();
  for (const mock of [false, true])
    for (const ext of ["command", "cmd"]) {
      const f = join(
        root,
        mock ? "scripts/mock" : "",
        name +
          (mock ? "-Mock" : "") +
          (ext === "command" ? "-macOS.command" : "-Windows.cmd"),
      );
      const code = fs.readFileSync(f, "utf8");
      if (ext === "command") {
        assert.match(code, /source \.\/backend\/runtime\.zsh/);
        assert.ok(code.includes("backend/server.js" + (mock ? " --mock" : "")));
        assert.doesNotMatch(code, /source .*\.command/);
      }
      if (ext === "command" && process.platform !== "win32")
        fs.accessSync(f, fs.constants.X_OK);
      if (ext === "cmd") {
        const cmd = code;
        assert.ok(cmd.includes('"windows\\launcher\\main.mjs"'));
        assert.ok(cmd.includes("--previous"));
        assert.equal(cmd.includes("--research"), mock);
        assert.ok(!cmd.includes("%*"));
      }
    }
});

test("changing just brand.json updates the launchers and guides, including a second rename", (t) => {
  const dir = fixture(t);
  function sync(name) {
    const file = join(dir, "shared/brand.json");
    const config = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...config, name }));
    execFileSync(process.execPath, ["scripts/sync-brand.mjs"], { cwd: dir });
  }
  const originals = ["command", "cmd"].flatMap((ext) =>
    ["", "scripts/mock/"].map((folder) => {
      const suffix =
        (folder ? "-Mock" : "") +
        (ext === "command" ? "-macOS.command" : "-Windows.cmd");
      return {
        folder,
        suffix,
        bytes: fs.readFileSync(join(dir, folder, launcherName() + suffix)),
      };
    }),
  );
  sync("研究 Studio");
  const f = join(dir, "研究 Studio-macOS.command");
  const before = fs.statSync(f);
  sync("研究 Studio");
  assert.equal(fs.statSync(f).ino, before.ino);
  sync("研究 Studio Plus");
  assert.ok(!fs.existsSync(f));
  const config = JSON.parse(
    fs.readFileSync(join(dir, "shared/brand.json"), "utf8"),
  );
  assert.ok(config.previousNames.includes(launcherName()));
  assert.ok(config.previousNames.includes("研究 Studio"));
  for (const { folder, suffix, bytes } of originals) {
    assert.ok(!fs.existsSync(join(dir, folder, launcherName() + suffix)));
    assert.ok(!fs.existsSync(join(dir, folder, "研究 Studio" + suffix)));
    const entry = join(dir, folder, "研究 Studio Plus" + suffix);
    assert.deepEqual(fs.readFileSync(entry), bytes);
    if (suffix.endsWith(".command") && process.platform !== "win32")
      fs.accessSync(entry, fs.constants.X_OK);
  }
  const readme = fs.readFileSync(join(dir, "README.md"), "utf8");
  assert.ok(
    readme.startsWith("# 研究 Studio Plus\n") ||
      readme.startsWith("# 研究 Studio Plus\r\n"),
  );
  assert.ok(readme.includes("研究 Studio Plus-macOS.command"));
  assert.ok(readme.includes("研究 Studio Plus-Windows.cmd"));
  const mockGuide = fs.readFileSync(join(dir, "scripts/mock/USAGE.md"), "utf8");
  assert.ok(mockGuide.includes("研究 Studio Plus-Mock-macOS.command"));
  assert.ok(mockGuide.includes("研究 Studio Plus-Mock-Windows.cmd"));
  for (const file of ["docs/guide.md", "docs/guide.zh-TW.md"]) {
    const guide = fs.readFileSync(join(dir, file), "utf8");
    assert.ok(guide.startsWith("# 研究 Studio Plus "));
    assert.ok(guide.includes("研究 Studio Plus-macOS.command"));
    assert.ok(guide.includes("研究 Studio Plus-Windows.cmd"));
    assert.ok(guide.includes("%LOCALAPPDATA%\\ManyStride"));
  }
  const demo = /^https:\/\/github\.com\/user-attachments\/assets\/[\da-f-]+$/gm;
  const original = fs.readFileSync(join(root, "README.md"), "utf8").match(demo);
  assert.equal(original?.length, 1);
  assert.deepEqual(readme.match(demo), original);
  const zhReadme = fs.readFileSync(join(dir, "README.zh-TW.md"), "utf8");
  assert.deepEqual(zhReadme.match(demo), original);
  assert.ok(
    readme.includes(
      "https://github.com/Ann0831/ManyStride/archive/refs/heads/main.zip",
    ),
  );
  assert.ok(!readme.includes("研究 Studio Plus Plus"));
  sync(launcherName());
  const restored = JSON.parse(
    fs.readFileSync(join(dir, "shared/brand.json"), "utf8"),
  );
  assert.ok(!restored.previousNames.includes(launcherName()));
  assert.ok(restored.previousNames.includes("研究 Studio Plus"));
});

test("reject unsafe names and never replace an unrelated launcher or partially rename docs", (t) => {
  const dir = fixture(t);
  for (const name of [
    "../demo",
    "A/B",
    "C:\\demo",
    "NUL",
    "con.txt",
    "Bad. ",
    "bad\nname",
    "",
    "a".repeat(240),
  ])
    assert.throws(() => launcherName(name), /Invalid/);
  const readme = fs.readFileSync(join(dir, "README.md"), "utf8");
  const blocked = join(dir, "scripts/mock/Blocked-Mock-Windows.cmd");
  fs.writeFileSync(blocked, "user data");
  assert.throws(() => syncBrand(dir, "Blocked"), /Refusing/);
  assert.equal(fs.readFileSync(blocked, "utf8"), "user data");
  assert.equal(fs.existsSync(join(dir, "Blocked-macOS.command")), false);
  assert.equal(fs.readFileSync(join(dir, "README.md"), "utf8"), readme);
});

test(
  "the last regular launch owns the shortcut even if both copies exist or the old folder moved",
  { skip: process.platform === "win32" },
  (t) => {
    const home = fixture(t);
    const desktop = join(home, "Desktop");
    const name = launcherName();
    const link = join(desktop, name + ".command");
    const first = fixture(t);
    const second = fixture(t);
    const target = (dir) => join(dir, name + "-macOS.command");
    const launch = (dir, time) => {
      assert.ok(syncShortcut(desktop, dir, name, time));
      assert.equal(fs.readlinkSync(link), target(dir));
    };
    launch(first, 1);
    launch(second, 2);
    assert.ok(fs.existsSync(target(first)));
    launch(first, 3);
    assert.equal(syncShortcut(desktop, second, name, 2), false);
    assert.equal(fs.readlinkSync(link), target(first));
    const moved = join(home, "搬移後");
    fs.renameSync(first, moved);
    assert.ok(!fs.existsSync(link));
    launch(moved, 4);
    launch(second, 5);

    // A user replacement must not inherit the prior shortcut's ownership.
    fs.unlinkSync(link);
    fs.symlinkSync(target(moved), link);
    assert.equal(syncShortcut(desktop, second, name, 6), false);
    assert.equal(fs.readlinkSync(link), target(moved));
    assert.deepEqual(fs.readdirSync(desktop), [name + ".command"]);
  },
);

test(
  "adopt a verified older installation but leave unrelated and unknown broken links alone",
  { skip: process.platform === "win32" },
  (t) => {
    const first = fixture(t);
    const second = fixture(t);
    const desktop = join(second, "Desktop");
    const link = join(desktop, launcherName() + ".command");
    const file = launcherName() + "-macOS.command";
    const other = join(second, "docs", file);
    fs.symlinkSync(other, link);
    assert.equal(syncShortcut(desktop, second), false);
    fs.writeFileSync(other, "another launcher");
    assert.equal(syncShortcut(desktop, second), false);
    assert.equal(fs.readlinkSync(link), other);
    fs.unlinkSync(link);
    fs.symlinkSync(join(first, file), link);
    assert.ok(syncShortcut(desktop, second));
    assert.equal(fs.readlinkSync(link), join(second, file));
  },
);

test(
  "migrate only matching symlinks after confirming the new desktop target",
  { skip: process.platform === "win32" },
  (t) => {
    const dir = fixture(t);
    const desktop = join(dir, "Desktop");
    const old = join(desktop, "Parallel.command");
    const next = join(desktop, "Next.command");
    const other = join(dir, "other.command");
    fs.writeFileSync(other, "unrelated");
    fs.symlinkSync(join(dir, "Parallel.command"), old);
    assert.equal(syncShortcut(desktop, dir, "Next"), false);
    syncBrand(dir, "Next");
    fs.symlinkSync(other, next);
    assert.equal(syncShortcut(desktop, dir, "Next"), false);
    assert.equal(fs.readlinkSync(old), join(dir, "Parallel.command"));
    assert.equal(fs.readlinkSync(next), other);
    fs.unlinkSync(next);
    // A live file reusing the old name is outside the migration.
    const reused = join(dir, "Parallel.command");
    fs.writeFileSync(reused, "unrelated");
    assert.ok(syncShortcut(desktop, dir, "Next"));
    assert.equal(fs.readlinkSync(old), reused);
    fs.unlinkSync(reused);
    assert.ok(syncShortcut(desktop, dir, "Next"));
    assert.equal(fs.lstatSync(old, { throwIfNoEntry: false }), undefined);
    fs.symlinkSync(other, old);
    syncBrand(dir, "Third");
    assert.ok(syncShortcut(desktop, dir, "Third"));
    assert.equal(fs.readlinkSync(old), other);
    assert.equal(fs.lstatSync(next, { throwIfNoEntry: false }), undefined);
    assert.equal(
      fs.readlinkSync(join(desktop, "Third.command")),
      join(dir, "Third-macOS.command"),
    );
  },
);
