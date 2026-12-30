import test from "node:test";
import assert from "node:assert/strict";
import { createUIEventBus } from "../frontend/src/events/uiEventBus.js";
import { uiEvents } from "../frontend/src/events/eventNames.js";
import { createConversationHandlers } from "../frontend/src/events/handlers/conversationHandlers.js";
import { createApprovalHandlers } from "../frontend/src/events/handlers/approvalHandlers.js";
import { createDraftStore } from "../frontend/src/features/conversation/store.js";
import { canAnswer } from "../frontend/src/features/inbox/policy.js";
import { createInboxStore } from "../frontend/src/features/inbox/store.js";

function harness(t) {
  const controller = new AbortController();
  const uiBus = createUIEventBus();
  const signal = controller.signal;
  const draftStore = createDraftStore({ signal });
  const session = {
    state: { shared: true, epoch: "initial", turns: {}, requests: [] },
    get: (id) => ({ id }),
    running: (id) => Boolean(session.state.turns[id]),
  };
  const calls = [];
  const notices = [];
  const shared = {
    uiBus,
    signal,
    session,
    draftStore,
    dom: { toast: (msg) => notices.push(msg) },
    syncer: { sync: async () => {} },
    api: async (op, input) => {
      const request = Promise.withResolvers();
      calls.push({ op, input, ...request });
      return request.promise;
    },
  };
  const skillManager = {
    assignedSkills: () => [],
    skillInputs: () => ({ skills: ["assigned"] }),
  };
  createConversationHandlers({
    ...shared,
    skillManager,
    rules: { withRules: (_, text) => text + " +rules" },
  });
  createApprovalHandlers({ ...shared, inboxUI: { canAnswer } });
  t.after(() => {
    controller.abort();
    uiBus.dispose();
  });
  const emit = (action, payload) =>
    uiBus.emit(uiEvents[action], { epoch: "initial", ...payload });
  return {
    session,
    draftStore,
    calls,
    notices,
    emit,
    skillManager,
    syncer: shared.syncer,
  };
}
test("concurrent sends preserve subsequent edits even when the text is retyped identically", async (t) => {
  const { emit, draftStore, calls, session } = harness(t);
  session.state.turns.b = "active";
  const a = { id: "a", text: "same" };
  await emit("draft", a);
  draftStore.attachments.set("a", { url: "old" });
  await emit("options", { id: "a", settings: { effort: "medium" } });
  const pending = emit("send", a);
  await emit("send", a);
  assert.equal(draftStore.isSending("a"), true);
  const steering = emit("send", { id: "b", text: "extra", turnId: "active" });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].input.text, "same +rules");
  assert.equal(calls[0].input.image, "old");
  assert.equal(calls[1].input.text, "extra");
  assert.equal(calls[1].input.steer, true);
  assert.equal(calls[1].input.skills, undefined);
  calls[1].resolve({});
  await steering;
  assert.equal(draftStore.isSending("b"), false);
  await emit("draft", { id: "a", text: "changed" });
  await emit("draft", a);
  draftStore.attachments.set("a", { url: "new" });
  await emit("options", { id: "a", settings: { effort: "high" } });
  calls[0].resolve({});
  await pending;
  assert.equal(draftStore.isSending("a"), false);
  assert.equal(draftStore.drafts.get("a"), "same");
  assert.equal(draftStore.attachments.get("a").url, "new");
  assert.equal(draftStore.choicesByThread.get("a").effort, "high");
});

test("a stale stop or changed turn during Skill resolution cannot affect another turn", async (t) => {
  const { emit, skillManager, session, draftStore, calls, notices } =
    harness(t);
  const skills = Promise.withResolvers();
  skillManager.skillInputs = () => skills.promise;
  const input = { id: "a", text: "draft" };
  await emit("draft", input);
  const sending = emit("send", input);
  session.state.turns.a = "other";
  skills.resolve({});
  await sending;
  await emit("stop", { id: "a", turnId: "previous" });
  await emit("send", { ...input, turnId: "previous" });
  assert.equal(calls.length, 0);
  assert.equal(notices.length, 3);
  assert.equal(draftStore.drafts.get("a"), input.text);
});

test("approval forms share one lock and an old form cannot answer a reused ID", async (t) => {
  const { emit, calls, session } = harness(t);
  const store = createInboxStore();
  const request = {
    id: 1,
    decisions: ["accept", "decline"],
    p: { threadId: "a" },
  };
  session.state.requests = [request];
  store.sync(session.state);
  const payload = { id: "a", key: "1" };
  await emit("acceptForSession", payload);
  await emit("accept", { id: "b", key: "1" });
  const pending = emit("accept", payload);
  await emit("decline", { key: "1" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input.key, 1);
  assert.equal(calls[0].input.decision, "accept");
  session.state = { ...session.state, epoch: "new" };
  const diff = store.sync(session.state);
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.added, [1]);
  calls[0].resolve({});
  await pending;
  await emit("decline", payload);
  assert.equal(calls.length, 1);
  session.state.requests = [{ id: 1, p: { threadId: "a", questions: [] } }];
  await emit("skipQuestion", { ...payload, epoch: "new" });
  assert.equal(calls.length, 1);
  store.dispose();
});

test("a question reconnects once before sending and never crosses a changed connection", async (t) => {
  const { emit, calls, session, syncer } = harness(t);
  const question = {
    id: "question",
    method: "asyncQuestion",
    p: { threadId: "a", turnId: "one", questions: [{ id: "x" }] },
  };
  const payload = { key: question.id, answers: { x: "plan" } };
  session.state.requests = [question];
  session.disconnected = true;
  let refreshes = 0;
  syncer.sync = async () => {
    refreshes++;
    session.disconnected = false;
  };
  const first = emit("answer", payload);
  const second = emit("answer", payload);
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(refreshes, 1);
  assert.deepEqual(calls[0].input.answers, payload.answers);
  calls[0].resolve({});
  await Promise.all([first, second]);
  session.disconnected = true;
  syncer.sync = async () => {
    session.state.epoch = "changed";
    session.disconnected = false;
  };
  const result = await emit("answer", payload);
  assert.equal(result.ok, false);
  assert.equal(calls.length, 1);
});

test("a failed optimistic send restores text and image without replacing newer drafts", async (t) => {
  const { draftStore, emit, calls } = harness(t);
  const file = { url: "image" };
  const input = { id: "a", text: "attach this" };
  await emit("draft", input);
  draftStore.attachments.set(input.id, file);
  const first = emit("send", input);
  assert.equal(draftStore.drafts.get("a"), "");
  assert.equal(draftStore.attachments.has("a"), false);
  assert.equal(draftStore.echoes("a", [], "initial")[0].file, file);
  await Promise.resolve();
  calls[0].reject(Error("offline"));
  await first;
  assert.equal(draftStore.echoes("a", [], "initial").length, 0);
  assert.equal(draftStore.drafts.get("a"), input.text);
  assert.equal(draftStore.attachments.get("a"), file);
  const retry = emit("send", input);
  await emit("draft", { id: "a", text: "next" });
  draftStore.attachments.set("a", { url: "next.png" });
  calls[1].reject(Error("offline"));
  await retry;
  assert.equal(draftStore.drafts.get("a"), "next");
  assert.equal(draftStore.attachments.get("a").url, "next.png");
});

test("identical follow-ups each have one echo until their turn entry appears", async (t) => {
  const { draftStore, emit, calls, session } = harness(t);
  session.state.turns.a = "active";
  const input = { id: "a", text: "again", turnId: "active", userCount: 1 };
  const items = [{ type: "userMessage" }];
  const pending = () =>
    draftStore.echoes("a", [{ id: "active", items }], "initial").length;
  for (let n = 0; n < 2; n++) {
    const first = emit("send", input);
    calls[n].resolve({ id: "a" });
    await first;
    assert.equal(pending(), n + 1);
  }
  items.push({ type: "userMessage" });
  assert.equal(pending(), 1);
  items.push({ type: "userMessage" });
  assert.equal(pending(), 0);
});
