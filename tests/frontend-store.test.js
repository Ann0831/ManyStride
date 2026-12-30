import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../frontend/src/core/store.js";

const identity = (value) => value;

test("each subscriber gets an immediate selection and only relevant changes", () => {
  const store = createStore({ A: { text: "old" }, B: "idle" });
  const selectA = (state) => state.A;
  const cards = [];
  const panels = [];
  const offCard = store.subscribe(selectA, (a) => cards.push(a.text));
  const offPanel = store.subscribe(selectA, (a) => panels.push(a.text));
  store.setState((state) => ({ ...state, B: "running" }));
  assert.deepEqual(cards, ["old"]);
  store.setState({ A: { text: "live" } });
  assert.deepEqual(store.getState(), { A: { text: "live" } });
  offCard();
  offCard();
  store.setState({ A: { text: "complete" } });
  offPanel();
  assert.deepEqual(cards, ["old", "live"]);
  assert.deepEqual(panels, ["old", "live", "complete"]);
  store.subscribe(selectA, (a) => cards.push(a.text));
  assert.deepEqual(cards, panels);
});

test("selectors may provide custom equality for derived objects", () => {
  const store = createStore(0);
  const values = [];
  store.subscribe(
    (n) => ({ even: n % 2 === 0 }),
    (selection) => values.push(selection.even),
    (a, b) => a.even === b.even,
  );
  store.setState(2);
  store.setState(3);
  store.setState(5);
  assert.deepEqual(values, [true, false]);
});

test("nested batches publish once after the last synchronous write", () => {
  const store = createStore(0);
  const values = [];
  store.subscribe(identity, (n) => values.push(n));
  const result = store.batch(() => {
    store.setState(1);
    store.batch(() => store.setState((n) => n + 1));
    assert.equal(store.getState(), 2);
    assert.deepEqual(values, [0]);
    store.setState(3);
    return "done";
  });
  assert.equal(result, "done");
  store.batch(() => {
    store.setState(4);
    store.setState(3);
  });
  assert.deepEqual(values, [0, 3]);
  assert.throws(
    () =>
      store.batch(() => {
        store.setState(5);
        throw new Error("failed batch");
      }),
    /failed batch/,
  );
  store.setState(6);
  assert.deepEqual(values, [0, 3, 5, 6]);
});

test("a write during notification cannot deliver an older snapshot after a newer one", () => {
  const store = createStore(0);
  const seen = [];
  store.subscribe(identity, (n) => {
    if (n === 1) store.setState(2);
  });
  store.subscribe(identity, (n) => seen.push(n));
  store.setState(1);
  assert.deepEqual(seen, [0, 1, 2]);
});

test("a failing view does not block other subscribers or leak a failed subscription", () => {
  const store = createStore(0);
  const seen = [];
  assert.throws(
    () =>
      store.subscribe(identity, () => {
        throw new Error("mount failed");
      }),
    /mount failed/,
  );
  const off = store.subscribe(identity, (n) => {
    if (n === 1) throw new Error("patch failed");
  });
  store.subscribe(identity, (n) => seen.push(n));
  assert.throws(() => store.setState(1), /patch failed/);
  off();
  store.setState(2);
  assert.deepEqual(seen, [0, 1, 2]);
});

test("disposal clears pending notifications and ignores late writes", () => {
  const store = createStore(0);
  const seen = [];
  store.subscribe(identity, (n) => seen.push(n));
  store.batch(() => {
    store.setState(1);
    store.dispose();
  });
  store.dispose();
  store.setState(2);
  assert.equal(store.getState(), 1);
  assert.deepEqual(seen, [0]);
  assert.throws(() => store.subscribe(identity, () => {}), /disposed/);
});
