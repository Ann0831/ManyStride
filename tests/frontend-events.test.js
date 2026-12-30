import { test } from "node:test";
import assert from "node:assert/strict";
import { createUIEventBus } from "../frontend/src/events/uiEventBus.js";
import { createDomainEventBus } from "../frontend/src/events/domainEventBus.js";
import { createStore } from "../frontend/src/core/store.js";

test("UI operations start synchronously and await only their own handler", async () => {
  const ui = createUIEventBus();
  const sent = [];
  const first = Promise.withResolvers();
  ui.on("conversation:send", ({ threadId }) => {
    sent.push(threadId);
    return threadId === "A" ? first.promise : "accepted";
  });
  const sendA = ui.emit("conversation:send", { threadId: "A" });
  assert.deepEqual(sent, ["A"]);
  const sendB = ui.emit("conversation:send", { threadId: "B" });
  assert.deepEqual(sent, ["A", "B"]);
  assert.deepEqual(await sendB, { ok: true, value: "accepted" });
  first.resolve(42);
  assert.deepEqual(await sendA, { ok: true, value: 42 });
});

test("UI registration enforces one handler and reports missing handlers", async () => {
  const errors = [];
  const ui = createUIEventBus({ onError: (error) => errors.push(error) });
  const handler = () => true;
  const off = ui.on("action", handler);
  assert.throws(() => ui.on("action", handler), /Duplicate/);
  assert.throws(() => ui.on("action", () => {}), /Duplicate/);
  ui.off("action", handler);
  assert.deepEqual(await ui.emit("action"), {
    ok: false,
    code: "MISSING_HANDLER",
  });
  assert.equal(errors[0].code, "MISSING_HANDLER");
  const removeNew = ui.on("action", handler);
  off();
  assert.deepEqual(await ui.emit("action"), { ok: true, value: true });
  removeNew();
  assert.equal((await ui.emit("action")).ok, false);
});

test("UI errors preserve the action and payload without retrying", async () => {
  const errors = [];
  const ui = createUIEventBus({
    onError: (...args) => {
      errors.push(args);
      throw new Error("report failed");
    },
  });
  const payload = { requestId: "1" };
  const syncError = new Error("invalid");
  const asyncError = Object.assign(new Error("expired"), { code: "STALE" });
  ui.on("invalid", () => {
    throw syncError;
  });
  ui.on("expired", () => Promise.reject(asyncError));
  assert.deepEqual(await ui.emit("invalid", payload), {
    ok: false,
    code: "HANDLER_ERROR",
  });
  assert.deepEqual(await ui.emit("expired", payload), {
    ok: false,
    code: "STALE",
  });
  assert.deepEqual(errors, [
    [syncError, "invalid", payload],
    [asyncError, "expired", payload],
  ]);
});

test("domain notifications are ordered, isolated, and never replayed", async () => {
  const errors = [];
  const calls = [];
  const domain = createDomainEventBus({
    onError: async (...args) => {
      errors.push(args);
      throw new Error("report failed");
    },
  });
  const event = "turn:completed";
  const payload = { turnId: "1" };
  const syncError = new Error("sync");
  const asyncError = new Error("async");
  const pending = Promise.withResolvers();
  domain.emit(event, payload);
  const first = () => {
    calls.push(1);
    throw syncError;
  };
  domain.on(event, first);
  const off = domain.on(event, () => {
    calls.push(2);
    return pending.promise;
  });
  domain.on(event, (data) => calls.push(data));
  assert.deepEqual(calls, []);
  assert.equal(domain.emit(event, payload), undefined);
  assert.deepEqual(calls, [1, 2, payload]);
  assert.deepEqual(errors, [[syncError, event, payload]]);
  pending.reject(asyncError);
  await Promise.resolve();
  assert.deepEqual(errors[1], [asyncError, event, payload]);
  domain.off(event, first);
  off();
  domain.emit(event, payload);
  assert.deepEqual(calls, [1, 2, payload, payload]);
});

test("UI, store and domain subscriptions share a lifecycle and observe committed state", async () => {
  const seen = [];
  function start() {
    const ui = createUIEventBus();
    const domain = createDomainEventBus();
    const store = createStore("en");
    domain.on("settings:languageChanged", () => seen.push(store.getState()));
    ui.on("settings:changeLanguage", ({ language }) => {
      if (store.getState() === language) return;
      store.setState(language);
      domain.emit("settings:languageChanged", { language });
    });
    return {
      ui,
      domain,
      dispose() {
        ui.dispose();
        domain.dispose();
        store.dispose();
      },
    };
  }
  const first = start();
  const change = ({ ui }) =>
    ui.emit("settings:changeLanguage", { language: "zh-Hant" });
  await change(first);
  await change(first);
  first.dispose();
  first.dispose();
  assert.equal((await change(first)).ok, false);
  first.domain.emit("settings:languageChanged");
  assert.throws(() => first.ui.on("new", () => {}), /disposed/);
  assert.throws(() => first.domain.on("new", () => {}), /disposed/);
  const second = start();
  await change(second);
  assert.deepEqual(seen, ["zh-Hant", "zh-Hant"]);
  second.dispose();
});
