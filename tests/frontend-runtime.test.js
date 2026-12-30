import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import assert from "node:assert/strict";
import { createSessions } from "../frontend/src/runtime/sessions.js";
import { createSync } from "../frontend/src/runtime/sync.js";
import { createProgressStream } from "../frontend/src/api/progress.js";
import { domainEvents } from "../frontend/src/events/eventNames.js";

function state(patch = {}) {
  return {
    epoch: "one",
    active: ["a"],
    turns: { a: "t1" },
    revisions: { a: 1 },
    requests: [],
    owned: [],
    progressStream: true,
    ...patch,
  };
}

function history(id, name) {
  return {
    id,
    name,
    turns: [
      {
        items: [
          { type: "agentMessage", phase: "final_answer", text: name },
          { type: "agentMessage", phase: "commentary", text: "working" },
        ],
      },
    ],
  };
}

function setup(t) {
  const controller = new AbortController();
  const { signal } = controller;
  t.after(() => controller.abort());
  const calls = [],
    events = [],
    sources = [];
  const api = (op, params) => {
    const { promise, resolve, reject } = Promise.withResolvers();
    calls.push({ op, params, resolve, reject });
    return promise;
  };
  const domainBus = { emit: (event, data) => events.push([event, data]) };
  const session = createSessions({ api, signal, domainBus });
  class Source {
    readyState = 0;
    constructor(url) {
      assert.equal(url, "/progress");
      sources.push(this);
    }
    close() {
      this.readyState = 2;
    }
    // Also deliver queued messages after close, to simulate a late callback.
    send(text, threadId = "a", turnId = "t1") {
      this.onmessage({ data: JSON.stringify({ threadId, turnId, text }) });
    }
  }
  const stream = createProgressStream({ session, signal, Source });
  function commit(patch) {
    const next = state(patch);
    session.commit(next);
    stream.connect(next);
  }
  return { session, api, stream, commit, calls, events, sources, controller };
}

test("deduplicate reads per revision and ignore out-of-order history and live responses", async (t) => {
  const { session, calls, commit } = setup(t);
  commit();
  const stale = [session.read("a", true), session.read("a"), session.live("a")];
  const other = session.read("b", true);
  commit({ revisions: { a: 2 } });
  const fresh = [session.read("a"), session.read("a", true), session.live("a")];
  assert.deepEqual(
    calls.map((c) => [c.op, c.params.id]),
    [
      ["read", "a"],
      ["live", "a"],
      ["read", "b"],
      ["read", "a"],
      ["live", "a"],
    ],
  );
  const latest = history("a", "fresh");
  const turn = { id: "t1", items: [] };
  calls[3].resolve(latest);
  calls[4].resolve(turn);
  assert.deepEqual(await Promise.all(fresh), [true, true, turn]);
  calls[2].resolve(history("b", "other"));
  assert.equal(await other, true);
  calls[1].resolve({ id: "t1" });
  calls[0].resolve(history("a", "stale"));
  assert.deepEqual(await Promise.all(stale), [false, false, null]);
  assert.equal(session.get("a").name, "fresh");
  assert.equal(session.previews.get("a"), "fresh");
  assert.deepEqual(session.historyCache.get("a"), { turns: latest.turns });
  assert.equal(session.previews.get("b"), "other");
  assert.equal(session.historyCache.has("b"), false);
});

test("success notifications include fast turns, without replays on startup or reconnect", (t) => {
  const { session, events, commit } = setup(t);
  const poll = (completedTurns, epoch = "one") =>
    commit({ active: [], turns: {}, completedTurns, epoch });
  poll({ a: "old" });
  poll({ a: "old", b: "fast", c: "other" });
  poll({ b: "fast", c: "other" });
  session.disconnect();
  poll({ a: "offline" });
  poll({ a: "old" }, "two");
  assert.deepEqual(events, [
    [
      domainEvents.turnsSucceeded,
      {
        epoch: "one",
        turns: [
          { threadId: "b", turnId: "fast" },
          { threadId: "c", turnId: "other" },
        ],
      },
    ],
  ]);
});

test("an epoch switch isolates reused thread and turn IDs from old reads, progress and completion events", async (t) => {
  const { session, calls, events, sources, commit } = setup(t);
  commit();
  const first = session.read("a");
  calls[0].resolve(history("a", "cached"));
  await first;
  sources[0].send("waiting");
  const pending = [session.read("a"), session.live("a")];
  commit({ epoch: "two" });
  assert.equal(session.historyCache.size, 0);
  assert.equal(session.previews.size, 0);
  assert.equal(session.progress.size, 0);
  assert.equal(sources[0].readyState, 2);
  sources[1].send("new");
  sources[0].send("old");
  assert.equal(session.progress.get("a")?.text, "new");
  calls[1].resolve(history("a", "old"));
  calls[2].resolve({ id: "t1" });
  assert.deepEqual(await Promise.all(pending), [false, null]);
  assert.equal(session.previews.size, 0);
  assert.deepEqual(
    events,
    ["one", "two"].map((epoch) => [
      domainEvents.turnStarted,
      { epoch, threadId: "a", turnId: "t1" },
    ]),
  );
});

test("stream snapshots filter invalid messages, update subscribers once and keep unaffected turns", async (t) => {
  const { session, stream, sources, events, commit, calls } = setup(t);
  const both = { active: ["a", "b"], turns: { a: "t1", b: "t2" } };
  commit(both);
  const source = sources[0];
  assert.equal(stream.streamConnected(), false);
  source.readyState = 1;
  commit({ ...both, revisions: { a: 2 } });
  assert.equal(sources.length, 1);
  assert.equal(stream.streamConnected(), true);
  const changes = [];
  const unsubscribe = session.onProgress((ids) => changes.push([...ids]));
  source.onmessage({ data: "{" });
  source.send(42);
  source.send("inactive", "c");
  source.send("wrong turn", "a", "other");
  source.send("first");
  source.send("first");
  source.send("second");
  source.send("elsewhere", "b", "t2");
  assert.equal(session.progress.get("a")?.text, "second");
  const snapshots = [];
  session.subscribe(
    (s) => s.turns.a,
    (turn) => snapshots.push([turn, session.progress.get("a")?.text]),
  );
  commit({ ...both, turns: { a: "t3", b: "t2" } });
  assert.deepEqual(snapshots, [
    ["t1", "second"],
    ["t3", undefined],
  ]);
  assert.deepEqual(events.slice(2), [
    [domainEvents.turnCompleted, { epoch: "one", threadId: "a", turnId: "t1" }],
    [domainEvents.turnStarted, { epoch: "one", threadId: "a", turnId: "t3" }],
  ]);
  const live = session.live("a");
  calls[0].resolve({ id: "t1" });
  assert.equal(await live, null);
  source.send("late", "b", "t2");
  assert.equal(session.progress.get("b")?.text, "elsewhere");
  sources[1].send("", "b", "t2");
  assert.equal(session.progress.size, 0);
  unsubscribe();
  sources[1].send("final", "a", "t3");
  commit({ active: [], turns: {} });
  assert.equal(sources[1].readyState, 2);
  assert.equal(session.progress.size, 0);
  assert.deepEqual(changes, [["a"], ["a"], ["b"], ["a"], ["b"]]);
});

test("failed requests can retry and removal or shutdown invalidates pending reads", async (t) => {
  const { session, calls, sources, stream, controller, commit } = setup(t);
  commit();
  const failed = session.read("a");
  calls[0].reject(new Error("offline"));
  await assert.rejects(failed, /offline/);
  const retry = session.read("a");
  session.remove("a");
  const next = session.read("a");
  calls[1].resolve(history("a", "removed"));
  assert.equal(await retry, false);
  assert.equal(session.threads.has("a"), false);
  controller.abort();
  calls[2].resolve(history("a", "after shutdown"));
  assert.equal(await next, false);
  assert.equal(sources[0].readyState, 2);
  sources[0].send("late");
  stream.connect(state());
  assert.equal(sources.length, 1);
  assert.equal(session.progress.size, 0);
  assert.equal(session.historyCache.size, 0);
});

test("polls coalesce forced refreshes and restore the stream after reconnecting to the same snapshot", async (t) => {
  const { session, calls, sources, api, stream, controller } = setup(t);
  const refresh = Promise.withResolvers();
  const started = Promise.withResolvers();
  const errors = [];
  const { sync } = createSync({
    session,
    api,
    stream,
    signal: controller.signal,
    workspace: { watchedThreads: () => ["a"] },
    inboxUI: { checkPersistent() {} },
    effects: {
      onState() {},
      onDisconnect: (error) => errors.push(error.message),
      refreshViews() {
        started.resolve();
        return refresh.promise;
      },
    },
  });
  const first = sync();
  sync(false);
  sync();
  sync();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, { watch: ["a"] });
  calls[0].resolve(state());
  await started.promise;
  assert.equal(calls.length, 1);
  refresh.resolve();
  await setImmediate();
  assert.equal(calls.length, 2);
  calls[1].reject(new Error("offline"));
  await first;
  assert.deepEqual(errors, ["offline"]);
  assert.equal(session.disconnected, true);
  assert.equal(sources[0].readyState, 2);
  const reconnect = sync();
  calls[2].resolve(state());
  await reconnect;
  assert.equal(session.disconnected, false);
  assert.equal(sources.length, 2);
  sources[1].send("resumed");
  sources[0].send("late");
  assert.equal(session.progress.get("a")?.text, "resumed");
});

test("a completed turn stays visible during delayed history and is replaced exactly once", async (t) => {
  const { session, commit, calls } = setup(t);
  commit();
  const live = session.live("a");
  const last = {
    id: "t1",
    items: [{ type: "agentMessage", phase: "final_answer", text: "live" }],
  };
  calls[0].resolve(last);
  await live;
  commit({ active: [], turns: {} });
  assert.equal(session.awaitingHistory("a"), true);
  const read = session.read("a");
  calls[1].resolve({ id: "a", turns: [] });
  await read;
  assert.equal(session.running("a"), false);
  assert.deepEqual(session.timeline("a"), [last]);
  const persisted = { ...last, status: "completed" };
  const retry = session.read("a");
  calls[2].resolve({ id: "a", turns: [persisted] });
  await retry;
  assert.deepEqual(session.timeline("a"), [persisted]);
  assert.equal(session.awaitingHistory("a"), false);
});
