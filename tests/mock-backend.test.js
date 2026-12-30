import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { createMock } from "../backend/mock/backend.js";

test("mock tasks run independently and approval only changes the simulated conversation", async () => {
  const api = createMock({ delay: 0 });
  const { projects, data } = api({ op: "list" });
  assert.equal(projects.length, 4);
  const [trail, wind] = data;
  const state = () => api({ op: "state" });
  const read = () => api({ op: "read", id: trail.id });
  const send = () => api({ op: "send", id: trail.id, text: "改成夜間模式" });
  send();
  api({ op: "send", id: wind.id, text: "比較風速" });
  assert.ok(
    state().active.includes(trail.id) && state().active.includes(wind.id),
  );
  await wait(20);
  assert.deepEqual(state().active, [trail.id]);
  assert.match(state().latest[wind.id], /3.2 m\/s/);
  const key = state().requests[0].id;
  assert.throws(() =>
    api({ op: "answer", key: "unknown", decision: "accept" }),
  );
  api({ op: "answer", key, decision: "accept" });
  assert.equal(state().requests.length, 0);
  await wait(20);
  assert.match(state().latest[trail.id], /夜間版已完成/);
  assert.equal(state().completedTurns[trail.id], read().turns.at(-1).id);
  assert.match(read().turns.at(-1).items.at(-1).text, /data:image\/jpeg/);
  send();
  await wait(20);
  api({ op: "answer", key: state().requests[0].id, decision: "decline" });
  assert.match(state().latest[trail.id], /取消/);
  assert.notEqual(state().completedTurns[trail.id], read().turns.at(-1).id);
  assert.equal(read().turns.length, 3);
  assert.equal(createMock()({ op: "read", id: trail.id }), undefined);
});

test("new mock threads, steer and stop never invoke desktop or file actions", async () => {
  const api = createMock({ delay: 0 });
  const { id, turn } = api({ op: "send", cwd: "/fictional", text: "執行測試" });
  api({ op: "send", id, turnId: turn, steer: true, text: "加入手機版" });
  assert.equal(api({ op: "live", id }).items.length, 2);
  api({ op: "stop", id, turnId: turn });
  await wait(20);
  assert.equal(api({ op: "state" }).requests.length, 0);
  assert.equal(api({ op: "read", id }).turns[0].status, "interrupted");
  assert.equal(api({ op: "state" }).completedTurns[id], undefined);
  for (const op of [
    "video",
    "openHtml",
    "attachment",
    "switchDesktop",
    "unknown",
  ])
    assert.throws(() => api({ op, id }), /模擬模式/);
});

test("only the Pro research demo shows a weekly quota alone", () => {
  const research = createMock({ research: true, delay: 0 });
  const quota = research({ op: "quota" });
  assert.equal(quota.planType, "pro");
  assert.deepEqual(
    quota.windows.map((w) => w.minutes),
    [10080],
  );
  const standard = createMock({ delay: 0 })({ op: "quota" });
  assert.deepEqual(
    standard.windows.map((w) => w.minutes),
    [300, 10080],
  );
});

test("research mode keeps the physics and LoRA results separate, including approval", async () => {
  const api = createMock({ research: true, delay: 0 });
  const { projects, data } = api({ op: "list" });
  assert.equal(new Set(projects).size, 8);
  assert.equal(data.length, 20);
  const [band, lora] = data;
  assert.equal(api({ op: "state" }).active.length, 6);
  const response = (id) =>
    api({ op: "read", id }).turns.at(-1).items.at(-1).text;
  assert.match(response(band.id), /pmatrix/);
  api({ op: "send", id: band.id, text: "畫出能帶" });
  api({ op: "send", id: lora.id, text: "比較 Rank 16 和 32" });
  const active = api({ op: "state" }).active;
  assert.deepEqual(
    new Set(data.filter((t) => active.includes(t.id)).map((t) => t.cwd)),
    new Set(projects),
  );
  await wait(20);
  const [req] = api({ op: "state" }).requests;
  assert.equal(req.p.threadId, lora.id);
  assert.match(response(band.id), /80 meV/);
  assert.match(response(band.id), /data:image\/png/);
  assert.doesNotMatch(response(lora.id), /91.8%/);
  api({ op: "answer", key: req.id, decision: "accept" });
  await wait(20);
  assert.match(response(lora.id), /91.8%/);
  assert.match(response(lora.id), /data:image\/png/);
  assert.deepEqual(api({ op: "state" }).active, []);
});
