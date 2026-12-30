import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { createCompletions } from "../backend/completions.js";

const success = { id: "turn", status: "completed" };

test("missed spawn events resolve from metadata once for siblings and ignore unrelated forks", async () => {
  const reads = [];
  const feed = createCompletions(async (id) => {
    reads.push(id);
    if (id === "parent") return { id, name: "分析", cwd: "/research" };
    return {
      id,
      parentThreadId: "parent",
      agentNickname: id,
      preview: "private",
    };
  });
  feed.observeThread({
    id: "fork",
    forkedFromId: "parent",
    attachedToThreadId: "parent",
  });
  for (const id of ["worker1", "worker2", "fork"]) feed.record(id, success);
  feed.record("failed", { ...success, error: { message: "failure" } });
  feed.record("stopped", { ...success, status: "interrupted" });
  await tick();
  const { completedTurns, completionSources } = feed.snapshot();
  assert.deepEqual(Object.keys(completedTurns), ["worker1", "worker2", "fork"]);
  assert.deepEqual(reads, ["worker1", "worker2", "parent"]);
  assert.equal(completionSources.fork, undefined);
  for (const agent of ["worker1", "worker2"])
    assert.deepEqual(completionSources[agent], {
      parentId: "parent",
      name: "分析",
      cwd: "/research",
      agent,
    });
});

test("a stale metadata lookup cannot reconnect a thread to its previous parent", async () => {
  const result = Promise.withResolvers();
  const feed = createCompletions(() => result.promise);
  feed.record("worker", success);
  feed.clear();
  feed.observeThread({ id: "worker", name: "ordinary" });
  result.resolve({ id: "worker", parentThreadId: "old" });
  await tick();
  assert.equal(feed.snapshot().completedTurns.worker, undefined);
  feed.record("worker", success);
  assert.equal(feed.snapshot().completionSources.worker, undefined);
});

test("a missing parent or cyclic metadata never blocks unrelated completions", async () => {
  const feed = createCompletions(async () => {
    throw Error("expired");
  });
  feed.observeThread({ id: "a", parentThreadId: "b" });
  feed.observeThread({ id: "b", parentThreadId: "a" });
  feed.observeThread({ id: "child", parentThreadId: "hidden" });
  feed.observeThread({ id: "ordinary", source: "cli" });
  for (const id of ["a", "child", "ordinary"]) feed.record(id, success);
  await tick();
  const { completedTurns, completionSources } = feed.snapshot();
  assert.deepEqual(completionSources.a, { agent: undefined });
  assert.equal(completionSources.child.parentId, "hidden");
  assert.equal(completedTurns.ordinary, success.id);
});

test("messages to the root and siblings do not reverse or invent parent links", () => {
  const feed = createCompletions();
  function activity(from, to, agentPath, kind) {
    feed.observeItem(from, {
      type: "subAgentActivity",
      agentThreadId: to,
      agentPath,
      kind,
    });
  }
  feed.observeThread({ id: "main", name: "Analysis", cwd: "/lab" });
  for (const id of ["audit", "eval", "release"])
    activity("main", id, "/root/" + id, "started");
  activity("eval", "main", "/root", "interacted");
  activity("release", "main", "/root", "interacted");
  activity("audit", "eval", "/root/eval", "interacted");
  activity("audit", "peer", "/root/peer", "interacted");
  activity("audit", "main", "/root", "interacted");
  for (const id of ["release", "eval", "audit"]) {
    feed.record(id, success);
    assert.deepEqual(feed.snapshot().completionSources[id], {
      parentId: "main",
      name: "Analysis",
      cwd: "/lab",
      agent: "/root/" + id,
    });
    activity("main", id, "/root/" + id, "completed");
  }
  feed.record("main", success);
  feed.record("peer", success);
  const { completionSources } = feed.snapshot();
  assert.equal(completionSources.main, undefined);
  assert.deepEqual(completionSources.peer, { agent: "/root/peer" });
  activity("other", "peer", "/root/peer", "completed");
  assert.equal(feed.snapshot().completionSources.peer.parentId, "other");
});

test("incomplete thread events still resolve a child and never expose its prompt", async () => {
  const feed = createCompletions(async (id) => ({
    id,
    source: {
      subagent: {
        thread_spawn: { parent_thread_id: "root", agent_path: "/root/worker" },
      },
    },
  }));
  feed.observeThread({ id: "root", name: "Project" });
  feed.observeThread({ id: "child", cwd: "/project" });
  feed.record("child", success);
  await tick();
  assert.deepEqual(feed.snapshot().completionSources.child, {
    parentId: "root",
    name: "Project",
    cwd: undefined,
    agent: "/root/worker",
  });
});

test("subagent identity survives missing parent and later joins the correct session", async () => {
  const feed = createCompletions(async () => {
    throw Error("temporary thread");
  });
  feed.observeThread({
    id: "child",
    agentRole: "reviewer",
    preview: "private",
  });
  feed.record("child", success);
  await tick();
  assert.deepEqual(feed.snapshot().completionSources.child, {
    agent: "reviewer",
  });
  feed.observeThread({
    id: "child",
    source: { subAgent: { threadSpawn: { parentThreadId: "parent" } } },
  });
  feed.observeThread({ id: "child", source: "unknown" });
  assert.equal(feed.snapshot().completionSources.child.parentId, "parent");
  assert.equal(feed.snapshot().completionSources.child.agent, "reviewer");
});

test("a delayed spawn can identify a finished thread before any ordinary alert", async (t) => {
  let time = 10000;
  t.mock.method(Date, "now", () => time);
  const feed = createCompletions(async () => {
    throw Error("not persisted");
  });
  feed.record("pending", success);
  feed.record("missing", success);
  await tick();
  time += 900;
  assert.deepEqual(Object.keys(feed.snapshot().completedTurns), []);
  feed.observeItem("parent", {
    type: "subAgentActivity",
    agentThreadId: "pending",
    kind: "completed",
  });
  const state = feed.snapshot();
  assert.equal(state.completedTurns.pending, success.id);
  assert.equal(state.completionSources.pending.parentId, "parent");
  time += 600;
  assert.equal(feed.snapshot().completedTurns.missing, success.id);
});
