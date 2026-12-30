import { domainEvents } from "../../events/eventNames.js";
import { createNotifications } from "../../runtime/notifications.js";
import { $ } from "../../shared/dom.js";
import { canAnswer, isApproval, isOptional } from "./policy.js";
import { createInboxStore } from "./store.js";
import { patchRequests, renderInbox, renderRequest } from "./view.js";

export function createInbox({
  preferences,
  session,
  mockMode,
  dom,
  api,
  toast,
  workspace,
  quota,
  domainBus,
  uiBus,
  signal,
}) {
  const store = createInboxStore();
  const { approvalDialog } = dom;
  const notifications = createNotifications({
    preferences,
    session,
    view: dom.view,
    mockMode,
    api,
    toast,
    workspace,
    quota,
    domainBus,
    uiBus,
    signal,
    // Only expose notification metadata, never answers or command content.
    describeRequests(requestIds) {
      const ids = new Set(requestIds);
      return store
        .getState()
        .requests.filter((q) => ids.has(q.id))
        .map((q) => ({
          id: q.id,
          approval: isApproval(q),
        }));
    },
  });

  function request(q, location) {
    return renderRequest(q, session.get(q.p.threadId), location);
  }

  function blocked(id) {
    return session.pending(id).some((q) => !isOptional(q));
  }

  function syncInline(list, requests) {
    patchRequests(list, requests, session.state.epoch, request);
  }

  function inbox(show = true) {
    const { requests, epoch } = store.getState() ?? session.state;
    renderInbox({
      approvalDialog,
      requests,
      epoch,
      show,
      request,
      notificationLabel: notifications.notificationLabel,
    });
  }

  store.subscribe(
    (snapshot) => snapshot,
    (snapshot) => {
      if (!snapshot) return;
      if (snapshot.reset) notifications.clearApprovalNotice();
      $("#badge").textContent = snapshot.requests.length || "";
      inbox(approvalDialog.open || snapshot.added.length > 0);
    },
  );
  signal.addEventListener("abort", store.dispose, { once: true });

  // Only confirmed server requests enter the inbox. A question mark in
  // a chat reply is never an input request.
  function syncRequests(previous) {
    if (signal.aborted) return;
    const change = store.sync(session.state, previous);
    if (!change) return;
    const { epoch, removed, added } = change;
    for (const requestId of removed)
      domainBus.emit(domainEvents.approvalResolved, { epoch, requestId });
    if (added.length)
      domainBus.emit(domainEvents.requestsAdded, { epoch, requestIds: added });
  }

  return Object.assign(notifications, {
    canAnswer,
    request,
    blocked,
    syncRequests,
    syncInline,
    inbox,
  });
}
