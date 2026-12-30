import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { desktopPath, runtimePath } from "../shared/runtime-paths.js";
import { storagePrefix } from "../frontend/src/shared/storage.js";
import { nativeSkills } from "../backend/native-skills.js";

function fixture(t) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "manystride upgrade ")),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("existing profiles keep sharing settings and locks across tabs", () => {
  assert.equal(storagePrefix({}), "manystride");
  for (const key of [
    "parallelProjects",
    "parallelLanguage",
    "parallelRules:one",
    "parallelMockSkills:v1",
    "parallelSoundedIds:completed",
  ])
    assert.equal(storagePrefix({ [key]: "value" }), "parallel");
  assert.equal(
    storagePrefix({ parallelProjects: "[]", manystrideProjects: "[]" }),
    "manystride",
  );
  assert.equal(storagePrefix({ parallelOtherApp: "true" }), "manystride");
});

test("runtime, shortcuts and attachments reuse existing directories without moving them", (t) => {
  const home = fixture(t);
  const parent = path.join(home, "Library/Application Support");
  const check = (name, desktop) => {
    assert.equal(runtimePath(parent), path.join(parent, name));
    assert.equal(desktopPath(home), path.join(home, desktop));
    if (process.platform === "darwin") {
      const support = execFileSync(
        "/bin/zsh",
        [
          "-fc",
          'source ./backend/runtime.zsh && print -r -- "$manystride_support"',
        ],
        { env: { HOME: home }, encoding: "utf8" },
      );
      assert.equal(support.trim(), runtimePath(parent));
    }
  };
  check("ManyStride", ".codex-manystride");
  fs.mkdirSync(path.join(parent, "Parallel/shortcuts"), { recursive: true });
  fs.mkdirSync(path.join(home, ".codex-parallel/attachments"), {
    recursive: true,
  });
  check("Parallel", ".codex-parallel");
  fs.mkdirSync(path.join(parent, "ManyStride"));
  fs.mkdirSync(path.join(home, ".codex-manystride"));
  check("ManyStride", ".codex-manystride");
  assert.ok(fs.existsSync(path.join(home, ".codex-parallel/attachments")));
});

test("project skill links, IDs, restrictions and history survive an upgrade", async (t) => {
  const home = fixture(t);
  const cwd = path.join(home, "work");
  for (const dir of [cwd, ".parallel", "parallel-history", "parallel-scopes"])
    fs.mkdirSync(path.resolve(home, dir));
  const service = () =>
    nativeSkills(
      async (_, { cwds }) => ({
        data: cwds.map((cwd) => ({ cwd, skills: [] })),
      }),
      home,
    );
  const skill = service().create({
    id: "science",
    name: "科普",
    body: "original",
    allowedProjects: [cwd],
  });
  const dir = path.dirname(skill.path);
  assert.equal(
    dir,
    path.join(home, ".parallel/project-specific-skills/explain-science"),
  );
  fs.renameSync(
    path.join(dir, ".manystride-version"),
    path.join(dir, ".parallel-version"),
  );
  fs.mkdirSync(path.join(home, ".manystride"));
  fs.writeFileSync(path.join(home, ".manystride/config.json"), '{"port":5390}');
  const link = path.join(cwd, ".agents/skills/explain-science");
  const manage = (op, props) =>
    service().manage({ op, cwd, skillId: skill.id, ...props });
  const saved = await manage("skillDocument");
  assert.deepEqual(saved.allowedProjects, [cwd]);
  await manage("saveSkillDocument", {
    revision: saved.revision,
    document: saved.document + " edited",
  });
  assert.equal(fs.realpathSync(link), dir);
  assert.ok(fs.readdirSync(path.join(home, "parallel-history")).length);
  assert.ok(!fs.existsSync(path.join(home, "manystride-scopes")));
  await assert.rejects(service().inputs(home, [skill.id]));
});
