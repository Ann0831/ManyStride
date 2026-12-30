import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createUpdateCheck } from "../backend/updates.js";

const current = "0.0.1";
const latest = "0.1.0";
const local = async () => current;

test("only a higher major or minor on main warrants an update", async () => {
  for (const [installed, available, status] of [
    [current, latest, "update"],
    ["0.1.0", "0.1.0", "current"],
    ["0.1.0", "0.1.99", "current"],
    ["0.1.2", "0.1.0", "current"],
    ["0.9.99", "0.10.0", "update"],
    ["0.10.0", "0.9.99", "current"],
    ["1.99.99", "2.0.0", "update"],
    ["2.0.0", "1.99.99", "current"],
  ]) {
    const check = createUpdateCheck({
      local: async () => installed,
      remote: async () => available,
    });
    assert.deepEqual(
      await check(),
      status === "update"
        ? { status, current: installed, latest: available }
        : { status },
      installed + " → " + available,
    );
  }
});

test("missing or malformed versions stay quiet and invalid local copies stay offline", async () => {
  for (const value of [
    null,
    "",
    "1.0",
    "1.0.x",
    "1.0.0.1",
    "1.0.1-rc1",
    "v1.2.3",
    "01.2.3",
    "9007199254740992.0.0",
    "a".repeat(40),
  ]) {
    let calls = 0;
    const badLocal = createUpdateCheck({
      local: async () => value,
      remote: async () => {
        calls++;
        return latest;
      },
    });
    assert.equal((await badLocal()).status, "unavailable");
    assert.equal(calls, 0);
    const badRemote = createUpdateCheck({ local, remote: async () => value });
    assert.equal((await badRemote()).status, "unavailable");
  }
});

test("the running VERSION is checked against the public main file over HTTPS", async (t) => {
  const installed = readFileSync(
    new URL("../VERSION", import.meta.url),
    "utf8",
  ).trim();
  const next = Number(installed.split(".")[0]) + 1 + ".0.0";
  const request = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(next + "\r\n"),
  );
  assert.deepEqual(await createUpdateCheck()(), {
    status: "update",
    current: installed,
    latest: next,
  });
  assert.equal(request.mock.callCount(), 1);
  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(
    url,
    "https://raw.githubusercontent.com/Ann0831/ManyStride/main/VERSION",
  );
  assert.equal(options.redirect, "error");
  assert.ok(options.signal instanceof AbortSignal);
});

test("failed requests, oversized bodies and invalid public versions stay quiet", async (t) => {
  const request = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(latest),
  );
  for (const response of [
    new Response(latest, { status: 404 }),
    new Response(null, { status: 204 }),
    new Response(latest + " ".repeat(128)),
    new Response("<html>Unavailable</html>"),
    new Response(latest + "\n0.2.0"),
  ]) {
    request.mock.mockImplementationOnce(async () => response);
    assert.deepEqual(await createUpdateCheck({ local })(), {
      status: "unavailable",
    });
  }
});

test("a previous Windows build does not check the network", async (t) => {
  const previous = process.env.MANYSTRIDE_PREVIOUS;
  t.after(() => {
    if (previous == null) delete process.env.MANYSTRIDE_PREVIOUS;
    else process.env.MANYSTRIDE_PREVIOUS = previous;
  });
  process.env.MANYSTRIDE_PREVIOUS = "1";
  const request = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(latest),
  );
  assert.deepEqual(await createUpdateCheck()(), { status: "unavailable" });
  assert.equal(request.mock.callCount(), 0);
});

test("tabs share a lookup, recover from offline checks and pick up later versions", async () => {
  let time = 0,
    calls = 0;
  const check = createUpdateCheck({
    now: () => time,
    local,
    remote: async () => {
      calls++;
      if (calls === 1) throw Error("offline");
      return calls === 2 ? current : latest;
    },
  });
  const pair = await Promise.all([check(), check()]);
  assert.deepEqual(
    pair.map((x) => x.status),
    ["unavailable", "unavailable"],
  );
  assert.equal(calls, 1);
  time += 60000;
  assert.equal((await check()).status, "current");
  assert.equal((await check()).status, "current");
  assert.equal(calls, 2);
  time += 15 * 60000;
  assert.deepEqual(await check(), { status: "update", current, latest });
});
