import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { createPreferences } from "../backend/preferences.js";
import { createPreferences as createPreferenceClient } from "../frontend/src/runtime/preferences.js";
import { createWorkspace } from "../frontend/src/features/workspace/store.js";
import { preferencesAt, testEnv } from "./preferences-fixture.js";

const change = (key, value, previous = null) => ({ key, value, previous });

test("preferences preserve concurrent edits, reject stale batches, and leave broken files untouched", async (t) => {
  const home = testEnv(t).HOME;
  const root = path.join(home, ".manystride");
  fs.mkdirSync(root);
  const config = path.join(root, "config.json");
  fs.writeFileSync(config, '{"port":5390}');
  const a = createPreferences({ home }),
    b = createPreferences({ home });
  assert.deepEqual((await a.read()).values, {});
  const file = path.join(home, ".manystride", "state", "workspace.json");
  await a.update([change("projects", ["/A", "/B"])]);
  await b.update([change("language", "ja")]);
  const stale = await a.update([
    change("sound", true),
    change("projects", ["/C"]),
  ]);
  assert.ok(stale.conflict);
  assert.deepEqual(stale.values, { projects: ["/A", "/B"], language: "ja" });
  assert.equal(a.revision(), b.revision());
  for (const value of [
    change("../config", "x"),
    change("projects", ["/A", "/A"]),
    change("fontScale", 0),
    change("sound", 1),
    change("language", "unknown"),
  ])
    await assert.rejects(a.update([value]));
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  }
  assert.equal(fs.readFileSync(config, "utf8"), '{"port":5390}');
  fs.writeFileSync(file, "{!");
  assert.equal(a.revision(), null);
  await assert.rejects(a.read());
  await assert.rejects(b.update([change("sound", false)]));
  assert.equal(fs.readFileSync(file, "utf8"), "{!");
  if (process.platform !== "win32") {
    fs.renameSync(file, file + ".original");
    fs.symlinkSync(file + ".original", file);
    await assert.rejects(a.read(), /Invalid preferences file/);
  }
});

async function start(t, env, ...args) {
  const proc = spawn(
    process.execPath,
    ["backend/server.js", "--port=0", ...args],
    { env, stdio: ["ignore", "pipe", "inherit"] },
  );
  t.after(async () => {
    if (proc.exitCode === null && !proc.signalCode) {
      proc.kill();
      await once(proc, "exit");
    }
  });
  const [url] = await once(proc.stdout, "data", {
    signal: AbortSignal.timeout(6000),
  });
  return String(url).trim();
}

test("ports share the same local settings without Codex, with separate mock and research files", async (t) => {
  const env = testEnv(t);
  const one = await start(t, env),
    two = await start(t, env);
  await Promise.all([
    preferencesAt(one, { sound: false }),
    preferencesAt(two, { fontScale: 115 }),
  ]);
  assert.deepEqual(await preferencesAt(two), { sound: false, fontScale: 115 });
  assert.ok(!fs.existsSync(env.CODEX_HOME));
  const mock = await start(t, env, "--mock"),
    research = await start(t, env, "--mock", "--research");
  await preferencesAt(mock, { language: "ja" }, true);
  assert.deepEqual(await preferencesAt(research, undefined, true), {});
  await preferencesAt(research, { language: "de" }, true);
  assert.deepEqual(await preferencesAt(mock, undefined, true), {
    language: "ja",
  });
  assert.deepEqual(await preferencesAt(one), { sound: false, fontScale: 115 });
  for (const [origin, mode, status] of [
    [mock, true, 403],
    [one, true, 400],
  ]) {
    const res = await fetch(one + "/api", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ op: "preferences/read", mock: mode }),
    });
    assert.equal(res.status, status);
  }
});

test("distinct browser profiles on different ports share card order and settings after a reload", async (t) => {
  const env = testEnv(t);
  const one = await start(t, env, "--mock"),
    two = await start(t, env, "--mock");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const a = await browser.newPage(),
    b = await browser.newPage();
  for (const page of [a, b]) page.setDefaultTimeout(9000);
  await a.addInitScript(() => {
    localStorage.parallelLanguage = "de";
    localStorage.parallelPins = '["/legacy"]';
  });
  await Promise.all([a.goto(one), b.goto(two)]);
  await a.locator(".card[data-project]").first().waitFor();
  const order = (page) =>
    page
      .locator(".card[data-project]")
      .evaluateAll((cards) => cards.map((c) => c.dataset.project));
  const projects = (await order(a)).reverse();
  assert.ok(projects.length > 1);
  assert.equal(await a.locator("#language").inputValue(), "en");
  await a.locator("#fontScale").evaluate((s) => {
    s.value = 120;
    s.dispatchEvent(new Event("input", { bubbles: true }));
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await b.waitForFunction(
    () => document.querySelector("#fontScale").value === "120",
  );
  await preferencesAt(two, { projects }, true);
  await a.waitForFunction(
    (first) =>
      document.querySelector(".card[data-project]")?.dataset.project === first,
    projects[0],
  );
  await b.evaluate(() => localStorage.clear());
  await b.reload();
  await b.locator(".card[data-project]").first().waitFor();
  assert.deepEqual(await order(b), projects);
  assert.equal(await b.locator("#fontScale").inputValue(), "120");
});

test("Codex profiles isolate pins and saved rules, and the first successful send moves the latest saved version", async (t) => {
  const home = testEnv(t).HOME;
  const open = (profile) =>
    createPreferences({ home, codexHome: path.join(home, profile) });
  const first = open("default"),
    other = open("work");
  const draft = "rules:draft:1";
  await first.read();
  const skills = [
    {
      id: "native:abc",
      category: "native",
      name: "Test",
      sessions: ["one"],
      assignedProjects: ["/project"],
      includeDescription: true,
    },
  ];
  await first.update([
    change("skills", skills),
    change(draft, {}),
    change("projects", ["/project"]),
    change("seen:0.2", true),
  ]);
  const values = { outcome: "check draft", attach: true };
  await open("default").update([change(draft, values, {})]);
  const moved = await first.update([
    change(draft, { movedTo: "one" }, {}),
    change("long:one", true),
  ]);
  assert.deepEqual(moved.values["rules:one"], values);
  assert.deepEqual(moved.values[draft], { movedTo: "one" });
  assert.ok(
    (await other.update([change("rules:one", values)], moved.revision))
      .conflict,
  );
  const conflict = await first.update([
    change(draft, { outcome: "stale" }, values),
  ]);
  assert.ok(conflict.conflict);
  assert.deepEqual((await open("default").read()).values, moved.values);
  assert.deepEqual((await other.read()).values, {
    projects: ["/project"],
    "seen:0.2": true,
  });
  await other.update([change("rules:one", { outcome: "different" })]);
  assert.deepEqual((await first.read()).values, moved.values);
  await first.update([
    change("rules:one", null, values),
    change("long:one", null, true),
  ]);
  assert.ok(!("rules:one" in (await first.read()).values));
  for (const item of [
    change("long:draft:1", true),
    change("rules:one", { movedTo: "two" }),
    change("rules:one", { message: "no" }),
    change("skills", [{ ...skills[0], sessions: 123 }]),
  ])
    await assert.rejects(first.update([item]));
});

test("restarting each mock keeps project pins and templates but drops thread state", async (t) => {
  const home = testEnv(t).HOME;
  for (const research of [false, true]) {
    const opts = { home, mock: true, research };
    const server = createPreferences(opts);
    const initial = await server.read();
    assert.deepEqual(initial.values, {});
    const skill = {
      id: "template",
      name: "Notes",
      body: "Write notes",
      sessions: ["mock-1"],
      assignedProjects: ["/A"],
    };
    const saved = await server.update([
      change("skills", [skill]),
      change("long:mock-1", true),
      change("rules:mock-1", { attach: true, stop: "mock-only" }),
      change("projects", ["/A", "/B"]),
    ]);
    assert.equal(saved.values["rules:mock-1"].stop, "mock-only");
    assert.deepEqual((await server.read()).values.skills, [skill]);
    const file = path.join(
      home,
      ".manystride",
      "state",
      research ? "research.json" : "mock.json",
    );
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), /mock-1|mock-only/);
    const restart = await createPreferences(opts).read();
    assert.notEqual(restart.revision, saved.revision);
    assert.deepEqual(restart.values, {
      projects: ["/A", "/B"],
      skills: [{ ...skill, sessions: [] }],
    });
  }
});

test("optimistic updates serialize, recover after write failures and preserve picker edits across windows", async (t) => {
  const home = testEnv(t).HOME;
  const storage = createPreferences({ home });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const errors = [];
  let reject = false;
  const client = createPreferenceClient({
    signal: controller.signal,
    onError: (error) => errors.push(error.message),
    api: async (op, body) => {
      if (op === "preferences/read") return storage.read();
      if (reject) throw Error("write failed");
      return storage.update(body.changes, body.revision);
    },
  });
  await client.refresh();
  await Promise.all([
    client.set("fontScale", 110),
    client.set("fontScale", 115),
    client.set("projects", ["/A", "/B"]),
  ]);
  assert.equal((await storage.read()).values.fontScale, 115);
  const workspace = createWorkspace({ preferences: client });
  workspace.beginSelection();
  workspace.toggle("/A", true);
  workspace.toggle("/D", true);
  await storage.update([change("projects", ["/C", "/B", "/A"], ["/A", "/B"])]);
  await client.refresh();
  workspace.applySelection();
  await client.refresh();
  assert.deepEqual((await storage.read()).values.projects, ["/C", "/B", "/D"]);
  reject = true;
  workspace.toggle("/E");
  assert.ok(workspace.pinnedProjects.includes("/E"));
  await client.refresh();
  assert.deepEqual(workspace.pinnedProjects, ["/C", "/B", "/D"]);
  assert.deepEqual(errors, ["write failed"]);
  reject = false;
  await storage.update([change("fontScale", 130, 115)]);
  assert.equal(await client.set("fontScale", 125), false);
  assert.equal(client.get("fontScale"), 130);
  assert.equal(errors.length, 2);
  assert.equal(await client.set("fontScale", 120), true);
  assert.equal((await storage.read()).values.fontScale, 120);
});

test("a remote save leaves a dirty principles editor intact and asks before overwriting", async (t) => {
  const env = testEnv(t);
  const base = await start(t, env, "--mock");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  await page.goto(base);
  const id = await page
    .locator(".card[data-project]")
    .first()
    .getAttribute("data-id");
  await page.goto(
    base + "/#/sessions/" + encodeURIComponent(id) + "/principles",
  );
  const input = page.locator("#ruleForm [name=outcome]");
  // Changing the hash can reload the page. Let the editor finish opening first.
  await input.waitFor();
  await page.reload();
  await input.fill("still typing");
  const key = "rules:" + id;
  const remote = { outcome: "from another window" };
  const received = page.waitForResponse(
    async (response) =>
      response.url() === base + "/api" &&
      response.request().postDataJSON().op === "preferences/read" &&
      (await response.json()).values[key]?.outcome === remote.outcome,
  );
  await preferencesAt(base, { [key]: remote }, true);
  await received;
  assert.equal(await input.inputValue(), "still typing");
  assert.equal(
    await input.evaluate((el) => el === document.activeElement),
    true,
  );
  const save = page.locator("#ruleForm [type=submit]");
  const question = page.waitForEvent("dialog");
  const click = save.click();
  await (await question).dismiss();
  await click;
  assert.deepEqual((await preferencesAt(base, undefined, true))[key], remote);
  assert.equal(await input.inputValue(), "still typing");
  page.once("dialog", (dialog) => dialog.accept());
  await save.click();
  await page
    .locator("#ruleForm [role=status]", { hasText: "Saved on this computer" })
    .waitFor();
  assert.equal(
    (await preferencesAt(base, undefined, true))[key].outcome,
    "still typing",
  );
});
