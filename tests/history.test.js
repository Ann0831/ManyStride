import { test } from "node:test";
import assert from "node:assert/strict";
import { readPage } from "../backend/history.js";

test("legacy history stays bounded and pages by ID across appends", async () => {
  const turns = Array.from({ length: 25 }, (_, i) => ({ id: "turn" + i }));
  const methods = [];
  const bridge = {
    async call(method, params) {
      methods.push(method);
      if (method === "thread/turns/list") throw Error("Method not found");
      assert.equal(params.includeTurns, true);
      return { thread: { turns } };
    },
  };
  const latest = await readPage(bridge, "chat");
  assert.equal(latest.turns.length, 10);
  turns.push({ id: "new" });
  const previous = await readPage(bridge, "chat", latest.nextCursor);
  const first = await readPage(bridge, "chat", previous.nextCursor);
  assert.equal(first.nextCursor, null);
  assert.deepEqual(
    [...first.turns, ...previous.turns, ...latest.turns],
    turns.slice(0, -1),
  );
  assert.equal(
    methods.filter((method) => method === "thread/turns/list").length,
    1,
  );
});

test("a temporary page failure cannot silently trigger a full read", async () => {
  const bridge = {
    async call(method) {
      assert.equal(method, "thread/turns/list");
      throw Error("offline");
    },
  };
  await assert.rejects(readPage(bridge, "chat"), /offline/);
});
