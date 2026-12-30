import brand from "../shared/brand.json" with { type: "json" };
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chooseProjectFolder } from "../backend/project-folder.js";

test("folder picker passes paths as data and returns only a directory", async (t) => {
  const project = await mkdtemp(join(tmpdir(), '研究 "A" & B '));
  t.after(() => rmdir(project));
  const result = await chooseProjectFolder(project, async (bin, args) => {
    assert.equal(bin, "/usr/bin/osascript");
    assert.equal(args[2], brand.name);
    assert.equal(args[3], project);
    assert.ok(!args[1].includes(project));
    return { stdout: project + "/\n" };
  });
  assert.equal(result, project);
  assert.equal(
    await chooseProjectFolder("", async () => ({ stdout: "/\n" })),
    "/",
  );
  await assert.rejects(
    chooseProjectFolder("", async () => ({
      stdout: import.meta.filename + "\n",
    })),
    /無法選擇資料夾/,
  );
});

test("folder picker handles missing starting folders, cancellation and concurrent clicks", async () => {
  const waiting = Promise.withResolvers();
  const pending = chooseProjectFolder("unknown", async (_bin, args) => {
    assert.deepEqual(args.slice(2), [brand.name]);
    return waiting.promise;
  });
  await assert.rejects(
    chooseProjectFolder("", () => assert.fail()),
    /請先完成/,
  );
  waiting.resolve({ stdout: "\n" });
  assert.equal(await pending, null);
  await assert.rejects(
    chooseProjectFolder("", async () => {
      throw Error("OS error");
    }),
    /無法選擇資料夾/,
  );
  assert.equal(
    await chooseProjectFolder("", async () => ({ stdout: "" })),
    null,
  );
});
