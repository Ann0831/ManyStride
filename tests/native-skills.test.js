import { testEnv, preferencesAt } from "./preferences-fixture.js";
import brand from "../shared/brand.json" with { type: "json" };
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { chromium } from "playwright-core";
import { nativeSkills } from "../backend/native-skills.js";
import { createSkillCatalog } from "../frontend/src/features/skills/catalog.js";

function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync("/tmp/parallel-native-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("only mock workspaces start with writing templates", () => {
  function skills(mockMode, saved = null) {
    return createSkillCatalog({
      mockMode,
      preferences: { get: () => saved },
      signal: new AbortController().signal,
    }).loadSkills();
  }
  assert.deepEqual(skills(false), []);
  assert.deepEqual(
    skills(true).map((s) => s.id),
    ["article", "science", "polish"],
  );
  assert.deepEqual(skills(true, []), []);
  const saved = [
    { id: "article", name: "Notes", body: "Edit", sessions: ["one"] },
  ];
  assert.deepEqual(skills(false, saved), saved);
});

test("personal skills share one editor, project policy and archive regardless of creator", async (t) => {
  const home = temp(t);
  const otherDir = path.join(home, "other", "資料");
  fs.mkdirSync(otherDir, { recursive: true });
  const rows = [];
  const service = nativeSkills(
    async (_, { cwds }) => ({
      data: cwds.map((cwd) => ({
        cwd,
        skills: rows.flatMap((r) => {
          if (fs.existsSync(r.path)) return [r];
          const link = path.join(
            cwd,
            ".agents/skills",
            path.basename(path.dirname(r.path)),
            "SKILL.md",
          );
          return fs.existsSync(link)
            ? [{ ...r, path: fs.realpathSync(link), scope: "repo" }]
            : [];
        }),
      })),
    }),
    home,
  );
  const file = path.join(home, "skills/notes/SKILL.md");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    "---\nname: notes\ndescription: Notes\n---\n\nWrite notes",
  );
  rows.push({ name: "notes", scope: "user", path: file, enabled: true });
  const template = {
    id: "article",
    name: '例子 "文章"',
    body: "段落\n---\n下一段",
    implicit: true,
  };
  const created = service.create(template);
  assert.equal(created.source, "user");
  assert.ok(Number.isFinite(created.updatedAt));
  rows.push({
    name: created.nativeName,
    path: created.path,
    scope: "user",
    enabled: true,
  });
  assert.throws(() => service.create(template));
  assert.throws(() => service.create({ ...template, id: "../x" }));
  assert.throws(() =>
    service.create({ ...template, id: "science", allowedProjects: [] }),
  );
  const ids = ["native:" + file, created.id];
  for (const id of ids) {
    const manage = (op, opts = {}) =>
      service.manage({ cwd: home, skillId: id, op, ...opts });
    const first = await manage("skillDocument");
    assert.equal(
      first.updatedAt,
      (await service.list([home])).skills.find((s) => s.id === id).updatedAt,
    );
    assert.ok(first.personal && first.editable);
    assert.equal(first.implicit, true);
    assert.equal(first.allowedProjects, null);
    assert.ok((await service.automatic(home)).skills.some((s) => s.id === id));
    const restricted = await manage("saveSkillDocument", {
      revision: first.revision,
      document: first.document + " changed",
      allowedProjects: [home, home + "/", otherDir],
      implicit: true,
    });
    assert.equal(restricted.implicit, false);
    assert.equal(
      restricted.updatedAt,
      (await service.list([home])).skills.find((s) => s.id === id).updatedAt,
    );
    assert.deepEqual(restricted.allowedProjects, [home, otherDir].sort());
    assert.equal((await service.inputs(home, [id], "chat-a")).length, 1);
    for (const other of ["chat-b", undefined]) {
      assert.equal((await service.inputs(home, [id], other)).length, 1);
      assert.equal((await service.inputs(otherDir, [id], other)).length, 1);
    }
    for (const cwd of [home + "/sub", "/blocked/資料"])
      await assert.rejects(service.inputs(cwd, [id], "chat-a"), /無法使用/);
    assert.ok(!(await service.automatic(home)).skills.some((s) => s.id === id));
    const skill = rows.find(
      (r) => r.path === (id === created.id ? created.path : file),
    );
    assert.ok(!fs.existsSync(skill.path));
    const yaml = path.join(path.dirname(restricted.path), "agents/openai.yaml");
    assert.match(
      fs.readFileSync(yaml, "utf8"),
      /allow_implicit_invocation: false/,
    );
    assert.ok(!fs.readFileSync(yaml, "utf8").includes("chat-a"));
    await assert.rejects(
      manage("archiveSkill", { revision: first.revision }),
      /變更/,
    );
    await assert.rejects(
      manage("saveSkillDocument", {
        revision: first.revision,
        document: first.document,
      }),
      /變更/,
    );
    const past = await manage("skillHistory", {
      version: restricted.versions[0].id,
    });
    assert.equal(past.document, first.document);
    const all = await manage("saveSkillDocument", {
      revision: restricted.revision,
      document: past.document,
      implicit: true,
      allowedProjects: null,
    });
    assert.equal(all.implicit, true);
    assert.equal((await service.inputs(home, [id], "chat-b")).length, 1);
    assert.ok((await service.automatic(home)).skills.some((s) => s.id === id));
    assert.equal(all.path, skill.path);
    fs.appendFileSync(
      path.join(path.dirname(all.path), "agents/openai.yaml"),
      "\n# changed externally\n",
    );
    await assert.rejects(
      manage("archiveSkill", { revision: all.revision }),
      /變更/,
    );
    const latest = await manage("skillDocument");
    fs.appendFileSync(skill.path, "external");
    await assert.rejects(
      manage("archiveSkill", { revision: latest.revision }),
      /變更/,
    );
    await manage("archiveSkill", {
      revision: (await manage("skillDocument")).revision,
    });
    assert.ok(!fs.existsSync(skill.path));
    rows.splice(rows.indexOf(skill), 1);
  }
  assert.equal(fs.readdirSync(path.join(home, "manystride-archive")).length, 2);
  fs.symlinkSync(
    path.dirname(created.path),
    path.join(home, "skills/explain-science"),
  );
  assert.throws(() => service.create({ ...template, id: "science" }));
});

test("native discovery uses one project-specific source, including after restart and reassignment", async (t) => {
  const home = temp(t);
  const cwd = path.join(home, "one/docs"),
    other = path.join(home, "two/docs");
  for (const dir of [cwd, other, cwd + "/sub"])
    fs.mkdirSync(dir, { recursive: true });
  const file = path.join(
    home,
    ".manystride/project-specific-skills/explain-science/SKILL.md",
  );
  const global = path.join(home, "skills/explain-science/SKILL.md");
  const link = (dir) => path.join(dir, ".agents/skills/explain-science");
  let enabled = true;
  const service = () =>
    nativeSkills(
      async (_, { cwds }) => ({
        data: cwds.map((cwd) => {
          const root = cwd.endsWith("/sub") ? path.dirname(cwd) : cwd;
          const candidate = path.join(link(root), "SKILL.md");
          const entry = fs.existsSync(global)
            ? global
            : fs.existsSync(candidate)
              ? fs.realpathSync(candidate)
              : null;
          return {
            cwd,
            skills: entry
              ? [
                  {
                    name: "explain-science",
                    scope: entry === global ? "user" : "repo",
                    path: entry,
                    enabled,
                  },
                ]
              : [],
          };
        }),
      }),
      home,
    );
  const skill = service().create({
    id: "science",
    name: "科普",
    body: "private body",
    allowedProjects: [cwd, other],
    projectAuto: true,
  });
  assert.equal(skill.path, file);
  assert.ok(!fs.existsSync(global));
  for (const dir of [cwd, other]) {
    assert.ok(fs.lstatSync(link(dir)).isSymbolicLink());
    assert.equal(fs.realpathSync(link(dir)), path.dirname(file));
  }
  const fresh = service();
  const manage = (op, opts) =>
    fresh.manage({ op, cwd, skillId: skill.id, ...opts });
  const state = await manage("skillDocument");
  assert.ok(state.implicit && state.projectAuto && state.personal);
  const listed = await fresh.list([cwd, other]);
  assert.equal(listed.skills.length, 1);
  assert.deepEqual(listed.skills[0].cwds, [cwd, other]);
  for (const dir of [cwd, other, cwd + "/sub"])
    assert.equal((await fresh.automatic(dir)).skills[0].id, skill.id);
  assert.equal((await fresh.automatic(home)).skills.length, 0);
  assert.equal((await fresh.list([home])).skills[0].name, "科普");
  assert.deepEqual(await fresh.inputs(cwd, []), []);
  assert.equal((await fresh.inputs(cwd, [skill.id]))[0].path, file);
  enabled = false;
  assert.equal((await fresh.automatic(cwd)).skills.length, 0);
  await assert.rejects(fresh.inputs(cwd, [skill.id]));
  enabled = true;
  const edited = await manage("saveSkillDocument", {
    revision: state.revision,
    document: state.document + " changed",
    allowedProjects: [other],
    projectAuto: false,
  });
  assert.ok(!fs.existsSync(link(cwd)));
  assert.match(
    fs.readFileSync(path.join(link(other), "SKILL.md"), "utf8"),
    /changed/,
  );
  assert.equal((await fresh.automatic(other)).skills.length, 0);
  assert.equal((await fresh.inputs(other, [skill.id])).length, 1);
  await assert.rejects(fresh.inputs(cwd, [skill.id]));
  const all = await manage("saveSkillDocument", {
    revision: edited.revision,
    document: edited.document,
    implicit: true,
    allowedProjects: null,
  });
  assert.equal(all.path, global);
  assert.ok(!fs.existsSync(link(other)) && !fs.existsSync(file));
  assert.equal((await fresh.automatic(home)).skills[0].id, "science");
  const moved = await manage("saveSkillDocument", {
    revision: all.revision,
    document: all.document,
    allowedProjects: [cwd],
    projectAuto: true,
  });
  await manage("archiveSkill", { revision: moved.revision });
  assert.ok(!fs.existsSync(file));
  assert.equal(fs.lstatSync(link(cwd), { throwIfNoEntry: false }), undefined);
});
test("link collisions and redirected parents roll back moves, documents and links", async (t) => {
  const home = temp(t),
    first = home + "/first",
    second = home + "/second";
  fs.mkdirSync(first);
  const target = "/.agents/skills/explain-science";
  fs.mkdirSync(second + target, { recursive: true });
  const svc = nativeSkills(
    async (_, { cwds }) => ({
      data: cwds.map((cwd) => ({
        cwd,
        skills: [
          {
            scope: "user",
            name: "explain-science",
            path: home + "/skills/explain-science/SKILL.md",
            enabled: true,
          },
        ],
      })),
    }),
    home,
  );
  const original = svc.create({
    id: "science",
    name: "Science",
    body: "original",
    implicit: true,
  });
  const reference = { skillId: "science", cwd: first };
  const state = await svc.manage({ ...reference, op: "skillDocument" });
  for (const bad of [second, home + "/third"]) {
    if (bad !== second) {
      fs.mkdirSync(bad);
      fs.symlinkSync(second + "/.agents", bad + "/.agents");
    }
    await assert.rejects(
      svc.manage({
        ...reference,
        op: "saveSkillDocument",
        revision: state.revision,
        document: state.document + " changed",
        allowedProjects: [first, bad],
      }),
    );
    assert.equal(
      fs.lstatSync(first + target, { throwIfNoEntry: false }),
      undefined,
    );
    assert.ok(fs.lstatSync(second + target).isDirectory());
    assert.equal(fs.readFileSync(original.path, "utf8"), state.document);
    assert.equal(
      (await svc.manage({ ...reference, op: "skillDocument" })).revision,
      state.revision,
    );
  }
});

test("legacy chat scopes stay restricted until an explicit project selection is saved", async (t) => {
  const home = temp(t);
  const cwd = path.join(home, "Team A", "docs");
  const other = path.join(home, "Team B", "docs");
  fs.mkdirSync(cwd, { recursive: true });
  const rows = [];
  const dir = path.join(home, "parallel-scopes");
  fs.mkdirSync(dir, { recursive: true });
  const service = nativeSkills(
    async (_, { cwds }) => ({
      data: cwds.map((cwd) => ({ cwd, skills: rows })),
    }),
    home,
  );
  const entry = service.create({
    id: "science",
    name: "Science",
    body: "Test",
    implicit: false,
  });
  rows.push({
    scope: "user",
    name: entry.nativeName,
    path: entry.path,
    enabled: true,
  });
  const { hash } = await import("../backend/skill-files.js");
  const file = path.join(dir, hash(entry.path) + ".json");
  fs.writeFileSync(file, JSON.stringify({ projects: [cwd, other] }));
  const manage = (op, props = {}) =>
    service.manage({ op, skillId: entry.id, cwd, ...props });
  assert.deepEqual((await manage("skillDocument")).allowedProjects, [
    cwd,
    other,
  ]);
  fs.writeFileSync(file, JSON.stringify(["legacy-id"]));
  const original = await manage("skillDocument");
  assert.deepEqual(original.allowedSessions, ["legacy-id"]);
  await service.inputs(cwd, [entry.id], "legacy-id");
  await assert.rejects(service.inputs(cwd, [entry.id], "another-id"));
  await assert.rejects(service.inputs(cwd, [entry.id]));
  const update = await manage("saveSkillDocument", {
    revision: original.revision,
    document: original.document + "\nEdit",
  });
  assert.deepEqual(update.allowedSessions, ["legacy-id"]);
  await manage("saveSkillDocument", {
    revision: update.revision,
    document: update.document,
    allowedProjects: [cwd],
  });
  rows[0].path = fs.realpathSync(
    path.join(cwd, ".agents/skills/explain-science/SKILL.md"),
  );
  rows[0].scope = "repo";
  await service.inputs(cwd, [entry.id]);
  await assert.rejects(service.inputs(other, [entry.id], "legacy-id"));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
    projects: [cwd],
    origin: entry.path,
  });
  fs.writeFileSync(file, JSON.stringify({ projects: [] }));
  await assert.rejects(service.inputs(cwd, [entry.id]));
});

test("catalog respects project paths, disabled skills, duplicates and allowlisting", async (t) => {
  const service = nativeSkills(async (op, { cwds }) => {
    assert.equal(op, "skills/list");
    return {
      data: cwds.map((cwd) => ({
        cwd,
        skills: [
          {
            name: "notes",
            path: "/first",
            scope: "user",
            enabled: cwd === "/a",
          },
          {
            name: "notes",
            path: "/second",
            scope: "repo",
            enabled: cwd === "/b",
          },
          { name: "no", path: "/disabled", scope: "user", enabled: false },
        ],
      })),
    };
  }, temp(t));
  const { skills } = await service.list(["/a", "/b"]);
  assert.equal(skills.length, 3);
  for (const id of [
    "native:/first",
    "native:/disabled",
    "native:/arbitrary",
    "/second",
  ])
    await assert.rejects(service.inputs("/b", [id]), /無法使用/);
  assert.deepEqual(
    await service.inputs("/b", ["native:/second", "native:/second"]),
    [{ type: "skill", name: "notes", path: "/second" }],
  );
});

test("browser to app-server dispatch uses native items for assigned skills, never the body", async (t) => {
  const dir = temp(t);
  const secondProject = path.join(dir, "other-project");
  fs.mkdirSync(secondProject);
  const sock = path.join(dir, "test.sock");
  const mock = http.createServer();
  const ws = new WebSocketServer({ server: mock });
  const thread = {
    id: "one",
    name: "測試對話",
    cwd: dir,
    turns: [],
    status: { type: "idle" },
  };
  const native = {
    name: "proofread",
    description: "Read-only example",
    path: dir + "/proofread/SKILL.md",
    scope: "user",
    enabled: true,
  };
  const file =
    dir + "/.manystride/project-specific-skills/write-articles/SKILL.md";
  const systemFile = dir + "/skills/.system/writer/SKILL.md";
  const doc = "---\nname: writer\ndescription: Writing\n---\n\nOriginal";
  fs.mkdirSync(path.dirname(systemFile), { recursive: true });
  fs.writeFileSync(systemFile, doc);
  const turns = [];
  let omitDescriptions = true;
  ws.on("connection", (client) =>
    client.on("message", (raw) => {
      const { id, method, params } = JSON.parse(raw);
      if (id == null) return;
      let result =
        {
          "thread/list": {
            data: [
              thread,
              { ...thread, id: "sibling", name: "Other", cwd: secondProject },
            ],
          },
          "thread/loaded/list": { data: [] },
          "thread/read": { thread },
          "thread/resume": { thread },
          "thread/start": { thread },
          "experimentalFeature/list": {
            data: [
              { name: "omit_skill_descriptions", enabled: omitDescriptions },
            ],
          },
          "model/list": { data: [] },
        }[method] || {};
      if (method === "skills/list") {
        const skills = [
          native,
          { name: "writer", scope: "system", path: systemFile, enabled: true },
          {
            ...native,
            name: "plugin-review",
            pluginId: "review",
            path: dir + "/plugins/cache/review/SKILL.md",
          },
        ];
        if (fs.existsSync(file))
          skills.push({
            ...native,
            name: fs.readFileSync(file, "utf8").match(/^name: (.+)$/m)[1],
            description: "目前目錄中的文章描述",
            interface: { displayName: "文章撰寫" },
            path: file,
            enabled: true,
          });
        result = {
          data: params.cwds.map((cwd) => ({ cwd, skills, errors: [] })),
        };
      }
      if (method === "turn/start") {
        turns.push(params);
        result = { turn: { id: "turn", items: [] } };
      }
      client.send(JSON.stringify({ id, result }));
    }),
  );
  mock.listen(sock);
  await once(mock, "listening");
  const server = spawn(process.execPath, ["backend/server.js", "--port=0"], {
    env: {
      ...testEnv(t),
      CODEX_HOME: dir,
      MANYSTRIDE_TEST_SOCKET: sock,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => {
    server.kill();
    for (const c of ws.clients) c.terminate();
    ws.close();
    mock.close();
  });
  const base = (await once(server.stdout, "data"))[0].toString().trim();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(5500);
  await preferencesAt(base, { language: "zh-Hant" });
  await page.goto(base);
  await page.locator("#library [data-action=open]").first().click();
  await page.locator("#skillNav").click();
  await page
    .locator("#skillList button")
    .filter({ hasText: "proofread" })
    .click();
  assert.ok(
    await page.locator("[name=instructions]").evaluate((el) => el.readOnly),
  );
  assert.equal(await page.locator("#deleteSkill").isVisible(), false);
  assert.equal(await page.locator("#skillTargets").count(), 0);
  assert.equal(
    await page
      .locator("#skillList button", { hasText: /文章撰寫|科普解說|文字潤飾/ })
      .count(),
    0,
  );

  // Older workspaces can still have local templates awaiting their first save.
  await preferencesAt(base, {
    skills: [
      { id: "article", name: "文章撰寫", body: "撰寫文章", sessions: [] },
      { id: "science", name: "科普解說", body: "說明科學", sessions: [] },
    ],
  });
  await page.reload();
  await page.locator("#library [data-action=open]").first().click();
  await page.locator("#skillNav").click();
  const save = page.locator("#skillForm [type=submit]");
  await page
    .locator("#skillList button")
    .filter({ hasText: "文章撰寫" })
    .click();
  assert.equal(await page.locator("[name=nativeName]").count(), 0);
  await page.locator("[name=description]").fill("撰寫面向一般讀者的文章");
  await page.locator("[name=instructions]").fill("不應該出現在使用者訊息裡");
  await page.getByRole("radio", { name: "只適用特定專案" }).check();
  await page.locator("#addSkillProject").click();
  await page
    .locator("#projectChoices button")
    .filter({ hasNotText: "other-project" })
    .first()
    .click();
  await save.click();
  await page.locator("#skillOrigin", { hasText: file }).waitFor();
  await page.locator("#skillBodyLabel", { hasText: "SKILL.md" }).waitFor();
  assert.match(
    await page.locator("[name=instructions]").inputValue(),
    /^---\nname: write-articles/,
  );
  assert.ok(
    await page.getByRole("radio", { name: "只適用特定專案" }).isChecked(),
  );
  assert.ok(await page.locator("#deleteSkill").isVisible());
  const auto = page.locator("#skillImplicit");
  assert.ok(await auto.isChecked());
  const include = page.locator("#skillIncludeDescription");
  assert.equal(await include.isChecked(), false);
  await include.check();
  await save.click();
  await page
    .locator("#skillForm:not([inert]) #skillIncludeDescription:checked")
    .waitFor();
  assert.equal(
    await page.locator("#skillForm [role=status]").innerText(),
    "已儲存於這台電腦",
  );
  assert.equal(await page.locator("#skillVersions").isVisible(), false);
  await page.locator("[data-action=backFromSkills]").click();
  await page.reload();
  await page.locator("article .skillButton").waitFor();
  await page.locator("#skillNav").click();
  await page.locator("#skillList button", { hasText: "文章撰寫" }).click();
  await page.locator("#skillIncludeDescription:checked:enabled").waitFor();
  assert.equal(await page.locator("#skillDetails").isVisible(), false);
  assert.equal(await page.locator("#skillTitle").innerText(), "文章撰寫");
  const documentEditor = page.locator("[name=instructions]");
  const beforeRename = await documentEditor.inputValue();
  assert.match(beforeRename, /description: "撰寫面向一般讀者的文章"/);
  await documentEditor.fill(
    beforeRename.replace("name: write-articles", "name: 文章潤稿"),
  );
  await save.click();
  await page.locator("#skillVersions").waitFor();
  assert.match(fs.readFileSync(file, "utf8"), /name: 文章潤稿/);
  assert.ok(await auto.isChecked());
  await page.locator("#addSkillProject").click();
  await page
    .locator("#projectChoices button", { hasText: "other-project" })
    .click();
  await save.click();
  await page
    .locator("#skillForm:not([inert]) #skillImplicit:enabled")
    .waitFor();
  const secondLink = path.join(secondProject, ".agents/skills/write-articles");
  assert.equal(fs.realpathSync(secondLink), path.dirname(file));
  await page.locator('#skillProjects button[title="移除專案"]').last().click();
  await auto.uncheck();
  assert.ok(await include.isDisabled());
  assert.equal(await include.isChecked(), false);
  await save.click();
  await page.locator("#scopeHint", { hasText: "手動選用" }).waitFor();
  await page.locator("#skillForm:not([inert]) #skillImplicit").check();
  assert.equal(await include.isChecked(), false);
  await include.check();
  assert.equal(fs.lstatSync(secondLink, { throwIfNoEntry: false }), undefined);
  await save.click();
  await page
    .locator("#skillForm:not([inert]) #skillImplicit:checked")
    .waitFor();
  await page.locator("[data-action=backFromSkills]").click();
  await page.locator("article .skillButton").click();
  await page.locator(".autoSkill", { hasText: "文章撰寫" }).waitFor();
  assert.deepEqual(
    await page.locator("#sessionSkills .skillMode").allTextContents(),
    ["可自動觸發"],
  );
  await page.keyboard.press("Escape");
  const sendTurn = async (payload) => {
    const response = await page.request.post(base + "/api", {
      headers: { Origin: base },
      data: { op: "send", text: "draft", ...payload },
    });
    assert.ok(response.ok(), await response.text());
    return turns.pop();
  };
  const send = async (payload) => (await sendTurn(payload)).input;
  const init = {
    cwd: dir,
    skillDescriptionIds: ["article", "article", "missing"],
  };
  const firstTurn = await sendTurn(init);
  assert.deepEqual(firstTurn.input, [
    { type: "text", text: "draft", text_elements: [] },
  ]);
  assert.deepEqual(firstTurn.additionalContext, {
    manystride_skill_descriptions: {
      kind: "untrusted",
      name: "skill_descriptions",
      value: JSON.stringify([
        { name: "文章潤稿", description: "目前目錄中的文章描述" },
      ]),
    },
  });
  for (const override of [
    { id: "one" },
    { skills: ["article"] },
    { text: "$文章潤稿 請修改" },
    { cwd: secondProject },
  ]) {
    assert.equal(
      (await sendTurn({ ...init, ...override })).additionalContext,
      undefined,
    );
  }
  omitDescriptions = false;
  assert.equal((await sendTurn(init)).additionalContext, undefined);
  omitDescriptions = true;
  for (const target of [{ id: "one", cwd: "/fake" }, { cwd: dir }]) {
    const sent = await send(target);
    assert.deepEqual(sent, [
      { type: "text", text: "draft", text_elements: [] },
    ]);
    const text = "$文章潤稿\n請修改這段文字";
    for (const skills of [[], ["article"]]) {
      assert.deepEqual(await send({ ...target, text, skills }), [
        { type: "text", text, text_elements: [] },
        { type: "skill", name: "文章潤稿", path: file },
      ]);
    }
    for (const text of ["討論 $文章潤稿", "$文章潤稿範例", "$文章潤稿/other"]) {
      assert.deepEqual(await send({ ...target, text }), [
        { type: "text", text, text_elements: [] },
      ]);
    }
  }
  thread.cwd = dir + "/another";
  assert.equal((await send({ id: "one", cwd: dir })).length, 1);
  thread.cwd = dir;
  await page.locator("#crumb [data-action=project]").click();
  await page.locator(".threadSummary .projectSkillButton").click();
  for (const name of ["文章撰寫", "proofread"]) {
    const checkbox = page
      .locator("#body .skillOptions label")
      .filter({ hasText: name })
      .locator("input");
    assert.equal(await checkbox.isChecked(), false);
    await checkbox.check();
  }
  await page.locator("#applySkills").click();
  await page.locator('.threadCard[data-id="one"] h2 button').click();
  await page.locator("article .skillButton").click();
  await page.locator("#sessionSkills .skillMode.fixed").waitFor();
  assert.deepEqual(
    await page.locator("#sessionSkills .autoSkill strong").allTextContents(),
    ["文章撰寫"],
  );
  await page.keyboard.press("Escape");
  assert.ok(
    (await preferencesAt(base)).skills.some(
      (s) =>
        s.category === "native" &&
        s.id === "article" &&
        s.allowedProjects?.includes(dir),
    ),
  );
  const text = page.locator("article textarea");
  await text.fill("請改稿");
  await page.locator("article [data-action=send]").click();
  await page.waitForFunction(
    () => document.querySelector("article textarea").value === "",
  );
  await page.locator("article [data-action=send]:enabled").waitFor();
  assert.equal(turns.length, 1);
  assert.equal(turns[0].threadId, "one");
  const [message, ...items] = turns[0].input;
  assert.deepEqual(message, {
    type: "text",
    text: items.map((item) => "$" + item.name).join(" ") + "\n請改稿",
    text_elements: [],
  });
  assert.deepEqual(
    items.sort((a, b) => Number(a.path !== file) - Number(b.path !== file)),
    [
      { type: "skill", name: "文章潤稿", path: file },
      { type: "skill", name: "proofread", path: native.path },
    ],
  );
  native.enabled = false;
  await text.fill("保持草稿");
  await page.locator("article [data-action=send]").click();
  await page.locator("#toast", { hasText: "無法使用" }).waitFor();
  assert.equal(await text.inputValue(), "保持草稿");
  assert.equal(turns.length, 1);
  await page.locator("#skillNav").click();
  const source = page.locator("#skillSource");
  await page
    .locator("#skillList button")
    .filter({ hasText: "writer" })
    .first()
    .waitFor();
  const list = page.locator("#skillList button:visible");
  assert.equal(await source.locator('option[value="parallel"]').count(), 0);
  await source.selectOption({ label: "個人" });
  assert.equal(await list.filter({ hasText: "proofread" }).count(), 1);
  assert.match(await list.filter({ hasText: "文章撰寫" }).innerText(), /個人/);
  await source.selectOption({ label: "外掛" });
  assert.equal(await list.count(), 1);
  assert.match(await list.innerText(), /plugin-review/);
  await source.selectOption({ label: "Codex 內建" });
  assert.equal(await list.count(), 1);
  assert.match(await list.innerText(), /Codex 內建/);
  await page.locator("#settingsNav").click();
  await page.locator("#language").selectOption("en");
  await page.locator("[data-action=backFromSettings]").click();
  assert.equal(await source.inputValue(), "system");
  assert.equal(
    await source.locator("option:checked").textContent(),
    "Codex Built-in",
  );
  assert.match(await list.innerText(), /Codex Built-in/);
  await page.locator("#settingsNav").click();
  await page.locator("#language").selectOption("zh-Hant");
  await page.locator("[data-action=backFromSettings]").click();
  await list.first().click();
  const body = page.locator("#skillForm [name=instructions]");
  await page.locator("#skillHelp", { hasText: "更新可能覆蓋" }).waitFor();
  assert.equal(await page.locator("#copySkill").count(), 0);
  assert.equal(await body.isEditable(), true);
  assert.equal(await body.inputValue(), doc);
  assert.equal(await page.locator("#skillOrigin").innerText(), systemFile);
  assert.equal(await page.locator("#deleteSkill").isVisible(), false);
  assert.equal(await page.locator("#scopeControls").isVisible(), true);
  assert.equal(
    await page.locator("#skillForm [name=category]").isVisible(),
    false,
  );
  const updated = page.locator("#skillUpdated time");
  const selectedTime = page.locator('#skillList [aria-pressed="true"] time');
  const originalTime = await updated.getAttribute("datetime");
  assert.equal(await page.locator("#skillVersions").isVisible(), false);
  await body.fill(doc + " Update");
  await save.click();
  await page.locator("#skillVersions").waitFor();
  assert.ok(fs.readFileSync(systemFile, "utf8").endsWith(" Update"));
  assert.notEqual(await updated.getAttribute("datetime"), originalTime);
  assert.equal(
    await selectedTime.getAttribute("datetime"),
    await updated.getAttribute("datetime"),
  );
  await page.locator("#versionSelect").selectOption({ index: 1 });
  const selectedVersion = await page.locator("#versionSelect").inputValue();
  const synced = page.waitForResponse(
    (r) =>
      r.url() === base + "/api" &&
      r.request().postDataJSON()?.op === "skillDocument",
  );
  await page.locator("#syncSkills").click();
  await synced;
  await page.locator("#restoreSkill:enabled").waitFor();
  assert.equal(
    await page.locator("#versionSelect").inputValue(),
    selectedVersion,
  );
  await page.locator("#restoreSkill").click();
  await page.waitForFunction(
    (value) => document.querySelector("#skillForm textarea").value === value,
    doc,
  );
  assert.ok(fs.readFileSync(systemFile, "utf8").endsWith(" Update"));
  await save.click();
  await page.waitForFunction(
    () => document.querySelectorAll("#versionSelect option").length === 3,
  );
  assert.deepEqual(fs.readdirSync(dir + "/skills").sort(), [".system"]);
  assert.equal(
    fs.realpathSync(dir + "/.agents/skills/write-articles/SKILL.md"),
    file,
  );
  assert.equal(fs.readFileSync(systemFile, "utf8"), doc);
  assert.equal(await page.locator("#skillTargets").count(), 0);

  // A refreshed tab can still be connected to a server from before project scopes.
  let supportsSessionScopes = true;
  await page.route("**/api", async (route) => {
    if (route.request().postDataJSON().op !== "state") return route.continue();
    const response = await route.fetch();
    const state = await response.json();
    delete state.skillProjectScopes;
    if (!supportsSessionScopes) delete state.skillScopes;
    await route.fulfill({ response, json: state });
  });
  await page.reload();
  await page.locator("#library [data-action=open]").first().waitFor();
  await page.locator("#skillNav").click();
  await page.locator("#addSkill").click();
  await page
    .locator("#scopeHint", { hasText: "請重啟 " + brand.name + " 後台" })
    .waitFor();
  assert.equal(
    await page.locator("#skillScope input:visible:disabled").count(),
    2,
  );
  supportsSessionScopes = false;
  await page.reload();
  await page.locator("#library [data-action=open]").first().waitFor();
  await page.locator("#skillNav").click();
  await source.selectOption("system");
  assert.equal(await list.count(), 1);
  assert.match(await list.innerText(), /writer/);
  assert.doesNotMatch(await list.innerText(), /全部專案/);
  assert.match(
    await page.locator(".skillNotice .hint").innerText(),
    /這台電腦/,
  );
  assert.equal(await page.locator("#scopeFilter").isVisible(), false);
  await list.click();
  await page.waitForFunction(
    (value) => document.querySelector("#skillForm textarea").value === value,
    doc,
  );
  assert.equal(await body.isEditable(), false);
  assert.equal(await save.isDisabled(), true);
  assert.equal(await page.locator("#copySkill").isVisible(), false);
  await page.locator("#syncSkills").click();
  await page.locator("#syncStatus", { hasText: "已同步" }).waitFor();
  await source.selectOption("plugin");
  assert.match(await list.innerText(), /plugin-review/);
  await source.selectOption("user");
  const science = list.filter({ hasText: "科普解說" });
  await science.click();
  assert.ok(await body.isEditable());
  assert.equal(await page.locator("#scopeControls").isVisible(), false);
  assert.match(await save.innerText(), /儲存至這台電腦/);
  await body.fill("範本修改測試");
  await save.click();
  const stamp = await updated.getAttribute("datetime");
  assert.ok(Number.isFinite(Date.parse(stamp)));
  assert.equal(await selectedTime.getAttribute("datetime"), stamp);
  assert.match(await updated.innerText(), /最後更新/);
  assert.equal(fs.existsSync(dir + "/skills/explain-science"), false);
  await page.reload();
  await page.locator("#library [data-action=open]").first().waitFor();
  await page.locator("#skillNav").click();
  await source.selectOption("user");
  await science.click();
  assert.equal(await body.inputValue(), "範本修改測試");
  assert.equal(await updated.getAttribute("datetime"), stamp);
  assert.deepEqual(errors, []);
});

test("automatic skills honor policy, enabled state and the session folder, and sort by newest file", async (t) => {
  const root = temp(t);
  const rows = [];
  function add(name, time, policy, extra = {}) {
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, "agents"), { recursive: true });
    const file = path.join(dir, "SKILL.md");
    fs.writeFileSync(file, "# " + name);
    fs.utimesSync(file, time, time);
    if (policy) {
      const yaml = path.join(dir, "agents", "openai.yaml");
      fs.writeFileSync(yaml, policy);
      fs.utimesSync(yaml, 300, 300);
    }
    const skill = { name, path: file, enabled: true, scope: "repo", ...extra };
    rows.push(skill);
    return skill;
  }
  const one = add("default", 100);
  add("disabled", 800, null, { enabled: false });
  add("explicit", 700, "policy: { allow_implicit_invocation: false }");
  add("plugin", 600, null, { pluginId: "off" });
  add("unreadable", 500, "policy: [");
  add("updated", 110, "policy:\n  allow_implicit_invocation: true # allow\n");
  add("middle", 200);
  add("explicit-json", 400);
  fs.writeFileSync(
    path.join(root, "explicit-json", "SKILL.json"),
    JSON.stringify({ policy: { allowImplicitInvocation: false } }),
  );
  const broken = add("missing", 450);
  fs.unlinkSync(broken.path);
  for (const row of rows) row.description = row.name + " description";
  const service = nativeSkills(async (op, params) => {
    if (op === "experimentalFeature/list") {
      assert.equal(params.threadId, "new");
      return params.cursor
        ? { data: [{ name: "omit_skill_descriptions", enabled: true }] }
        : { data: [], nextCursor: "next" };
    }
    const [cwd] = params.cwds;
    return { data: [{ cwd, skills: cwd === root ? rows : [] }] };
  }, root);
  const descriptions = (cwd) =>
    service.descriptionContext(
      { cwd, id: "new" },
      rows.filter((s) => s.name !== "middle").map((s) => "native:" + s.path),
      ["off"],
      [{ type: "skill", path: rows.find((s) => s.name === "updated").path }],
    );
  const context = await descriptions(root);
  assert.deepEqual(JSON.parse(context.manystride_skill_descriptions.value), [
    { name: "default", description: "default description" },
  ]);
  assert.equal(await descriptions("/other"), undefined);
  const { skills, skipped } = await service.automatic(root, ["off"]);
  const catalog = (await service.list([root])).skills;
  assert.equal(catalog.find((s) => s.name === "updated").updatedAt, 300000);
  assert.equal(catalog.find((s) => s.name === "disabled").updatedAt, 800000);
  assert.equal(catalog.find((s) => s.name === "missing").updatedAt, undefined);
  assert.deepEqual(
    skills.map((s) => s.name),
    ["updated", "middle", "default"],
  );
  assert.deepEqual(
    skills.map((s) => s.updatedAt),
    [300000, 200000, 100000],
  );
  assert.equal(skipped, 2);
  const id = "native:" + one.path;
  assert.deepEqual(await service.automatic(root, [], id), {
    document: "# default",
  });
  await assert.rejects(
    service.automatic(root, [], "native:" + rows[2].path),
    /無法使用/,
  );
  await assert.rejects(service.automatic("/other", [], id), /無法使用/);
  one.enabled = false;
  await assert.rejects(service.automatic(root, [], id), /無法使用/);
});

test("edit personal, project, built-in and plugin documents in place with immutable versions, conflicts, policy and source checks", async (t) => {
  const root = temp(t),
    home = path.join(root, "home"),
    project = path.join(root, "proj");
  const rows = [];
  const doc = "---\nname: notes\ndescription: Project notes\n---\n\nOld";
  function add(dir, scope, pluginId) {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "SKILL.md");
    fs.writeFileSync(file, doc);
    rows.push({ scope, pluginId, name: "notes", path: file, enabled: true });
    return "native:" + file;
  }
  const personal = add(path.join(home, "skills/notes"), "user");
  const repo = add(path.join(project, ".agents/skills/repo-notes"), "repo");
  const system = add(path.join(home, "skills/.system/notes"), "system");
  const plugin = add(path.join(home, "plugins/cache/notes"), "user", "plugin1");
  const other = add(path.join(root, "external/notes"), "user");
  const outsidePlugin = add(path.join(root, "external/plugin"), "plugin");
  const outsideSystem = add(path.join(root, "external/system"), "system");
  const readOnly = add(path.join(home, "plugins/cache/locked"), "plugin");
  fs.chmodSync(readOnly.slice(7), 0o444);
  const script = path.join(path.dirname(plugin.slice(7)), "demo.js");
  fs.writeFileSync(script, "// unchanged");
  const service = nativeSkills(
    async () => ({ data: [{ cwd: project, skills: rows }] }),
    home,
  );
  const manage = (skillId, op = "skillDocument", more = {}) =>
    service.manage({ cwd: project, op, skillId, ...more });
  for (const id of [personal, repo, system, plugin]) {
    const initial = await manage(id);
    assert.ok(initial.editable);
    const save = (revision, document) =>
      manage(id, "saveSkillDocument", { revision, document });
    await assert.rejects(
      save(initial.revision, doc.replace("notes", "renamed")),
      /name/,
    );
    const changed = await save(initial.revision, doc + " updated");
    assert.equal(changed.versions.length, 1);
    assert.equal(fs.readFileSync(id.slice(7), "utf8"), doc + " updated");
    if (id === system || id === plugin) {
      assert.equal(changed.personal, false);
      await assert.rejects(
        manage(id, "archiveSkill", { revision: changed.revision }),
        /無法直接修改/,
      );
      await assert.rejects(
        manage(id, "saveSkillDocument", {
          revision: changed.revision,
          document: changed.document,
          allowedProjects: [],
        }),
        /至少選擇一個專案/,
      );
    }
    await assert.rejects(save(initial.revision, doc), /變更/);
    const past = await manage(id, "skillHistory", {
      version: changed.versions[0].id,
    });
    assert.equal(past.document, doc);
    const restored = await save(changed.revision, past.document);
    assert.equal(restored.document, doc);
    assert.equal(restored.versions.length, 2);
    const restricted = await manage(id, "saveSkillDocument", {
      revision: restored.revision,
      document: doc,
      allowedProjects: [project],
    });
    assert.equal(restricted.implicit, false);
    assert.deepEqual(restricted.allowedProjects, [project]);
    await assert.rejects(
      manage(id, "skillHistory", { version: "../../escape" }),
    );
  }
  for (const id of [other, outsidePlugin, outsideSystem, readOnly]) {
    const { editable, revision } = await manage(id);
    assert.equal(editable, false);
    await assert.rejects(
      manage(id, "saveSkillDocument", { revision, document: doc + " bad" }),
      /無法直接修改/,
    );
  }
  await assert.rejects(manage("native:/not-listed/SKILL.md"), /無法使用/);
  assert.equal(fs.readFileSync(script, "utf8"), "// unchanged");
  await assert.rejects(manage(plugin, "copySkill"), /無法使用/);
  fs.renameSync(plugin.slice(7), plugin.slice(7) + ".old");
  fs.symlinkSync(personal.slice(7), plugin.slice(7));
  await assert.rejects(manage(plugin));
  fs.renameSync(repo.slice(7), repo.slice(7) + ".old");
  fs.symlinkSync(personal.slice(7), repo.slice(7));
  await assert.rejects(manage(repo));
  const template = service.create({
    id: "article",
    name: "First",
    body: "First version",
  });
  rows.push({
    scope: "user",
    name: template.nativeName,
    path: template.path,
    enabled: true,
  });
  const initial = await manage("article");
  assert.equal(initial.implicit, false);
  await manage("article", "saveSkillDocument", {
    revision: initial.revision,
    document: initial.document + " changed",
  });
  const { versions } = await manage("article", "skillHistory");
  assert.equal(versions.length, 1);
  assert.equal(
    (await manage("article", "skillHistory", { version: versions[0].id }))
      .document,
    initial.document,
  );
});

test("Chinese names publish unchanged and can be renamed in SKILL.md without losing the original assignment", async (t) => {
  const home = temp(t);
  const rows = [];
  const service = nativeSkills(
    async (_, { cwds }) => ({
      data: cwds.map((cwd) => ({ cwd, skills: rows })),
    }),
    home,
  );
  const skill = service.create({
    id: "31256789-1234-4567-8abc-123456789abc",
    name: "論文摘要",
    body: "整理研究方法與結論。",
    implicit: true,
  });
  assert.equal(skill.nativeName, "論文摘要");
  assert.equal(skill.path, path.join(home, "skills/論文摘要/SKILL.md"));
  rows.push({
    name: skill.nativeName,
    path: skill.path,
    enabled: true,
    scope: "user",
  });
  const other = service.create({
    id: "41256789-1234-4567-8abc-123456789abc",
    name: "PDF 摘要",
    body: "摘要",
  });
  assert.equal(other.nativeName, "pdf-摘要");
  const manage = (op, params) =>
    service.manage({ op, cwd: home, skillId: skill.id, ...params });
  const { document, revision } = await manage("skillDocument");
  assert.match(document, /^---\nname: 論文摘要\ndescription: "論文摘要"/);
  const rename = (name) =>
    manage("saveSkillDocument", {
      revision,
      document: document.replace("name: 論文摘要", "name: " + name),
    });
  await assert.rejects(rename("pdf-摘要"), /同名/);
  await assert.rejects(rename("../跳脫"), /63 字元/);
  assert.equal(fs.readFileSync(skill.path, "utf8"), document);
  const saved = await rename("整理研究結果");
  assert.equal(saved.nativeName, "整理研究結果");
  assert.equal(saved.path, skill.path);
  assert.equal(saved.implicit, true);
  assert.equal(saved.versions.length, 1);
  rows[0].name = saved.nativeName;
  assert.deepEqual(await service.inputs(home, [skill.id]), [
    { type: "skill", name: "整理研究結果", path: skill.path },
  ]);
  const old = await manage("skillHistory", { version: saved.versions[0].id });
  assert.match(old.document, /name: 整理研究結果/);
});

test("a semantic name survives project changes without exposing the internal UUID", async (t) => {
  const home = temp(t);
  const id = "31256789-1234-4567-8abc-123456789abc";
  const service = nativeSkills(
    async (_, { cwds }) => ({ data: cwds.map((cwd) => ({ cwd, skills: [] })) }),
    home,
  );
  const template = {
    id,
    name: "Analyze Lab Results",
    body: "Explain results.",
    implicit: true,
  };
  for (const nativeName of [
    "",
    "../escape",
    id,
    "parallel-" + id,
    "foo--bar",
    "123",
    "X",
    "a".repeat(64),
  ]) {
    assert.throws(() => service.create({ ...template, nativeName }), /63 字元/);
  }
  const skill = service.create({
    ...template,
    allowedProjects: [home],
    projectAuto: true,
  });
  assert.equal(skill.id, id);
  assert.equal(skill.nativeName, "analyze-lab-results");
  assert.equal(path.basename(path.dirname(skill.path)), skill.nativeName);
  assert.doesNotMatch(
    fs.readFileSync(skill.path, "utf8"),
    /parallel-|31256789/,
  );
  assert.throws(() =>
    service.create({ ...template, nativeName: "second-name" }),
  );
  assert.throws(
    () =>
      service.create({
        ...template,
        id: "science",
        nativeName: skill.nativeName,
      }),
    /同名/,
  );
  const fresh = (await service.list([home])).skills[0];
  assert.equal(fresh.id, id);
  assert.equal(fresh.nativeName, skill.nativeName);
});

test("renaming an old UUID skill preserves assignments, invocation policy, history and YAML comments", async (t) => {
  const home = temp(t);
  const id = "dddddddd-0000-4444-8888-ffffffffffff";
  const dir = path.join(home, "skills", "parallel-" + id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "SKILL.md");
  const before =
    "---\nname: parallel-" +
    id +
    ' # keep\ndescription: "摘要"\n---\n\nSummarize articles.\n';
  fs.writeFileSync(file, before);
  fs.writeFileSync(path.join(dir, ".parallel-version"), "a".repeat(64));
  const row = {
    scope: "user",
    path: file,
    name: "parallel-" + id,
    enabled: true,
  };
  const service = nativeSkills(
    async (_, { cwds }) => ({
      data: cwds.map((cwd) => ({ cwd, skills: [row] })),
    }),
    home,
  );
  const manage = (op, extra = {}) =>
    service.manage({ op, cwd: home, skillId: id, ...extra });
  const { document, revision } = await manage("skillDocument");
  await assert.rejects(
    manage("saveSkillDocument", { document, revision, nativeName: "invalid!" }),
    /63 字元/,
  );
  const result = await manage("saveSkillDocument", {
    document,
    revision,
    nativeName: "summarize-papers",
  });
  row.name = "summarize-papers";
  assert.equal(result.document, before.replace("parallel-" + id, row.name));
  assert.equal(result.implicit, true);
  assert.equal(result.path, file);
  assert.deepEqual(await service.inputs(home, [id]), [
    { type: "skill", name: row.name, path: file },
  ]);
  assert.equal((await service.automatic(home)).skills[0].nativeName, row.name);
  assert.equal(
    (await manage("skillHistory", { version: result.versions[0].id })).document,
    result.document,
  );
  await assert.rejects(
    manage("saveSkillDocument", {
      document,
      revision,
      nativeName: "stale-name",
    }),
    /外部變更/,
  );
});
