import { tr, localError } from "../../shared/i18n/index.js";

// Keep two adjacent pages. Breadcrumbs contain only the opaque cursors needed
// to walk back down, never a growing array of turn bodies or rendered HTML.
export function createHistoryWindow(box, load, repaint) {
  const before = box.querySelector(".olderTurns");
  const after = box.querySelector(".newerTurns");
  let tail, previous, next, pending, pinned;
  const cursors = [];
  const atLatest = () => cursors.length <= 1 && !pinned;
  const older = () => previous ?? tail;
  const newer = () => (cursors.length <= 1 ? (pinned ?? tail) : next);

  function controls() {
    before.hidden = !older()?.nextCursor;
    after.hidden = atLatest();
    for (const button of [before, after]) {
      const loading = pending?.button === button;
      button.disabled = !!pending;
      button.classList.toggle("loadingTurns", loading);
      button.ariaBusy = String(loading);
      button.textContent = loading
        ? tr("載入中…")
        : button.title || tr("載入更多");
    }
  }

  function reset() {
    cursors.length = 0;
    previous = next = pending = pinned = null;
    before.title = after.title = "";
    controls();
  }

  function atEdge(button) {
    return button === before
      ? box.scrollTop <= 1
      : box.scrollHeight - box.clientHeight - box.scrollTop <= 1;
  }

  async function move(button, manual = false) {
    if (pending || button.hidden || !tail) return;
    const up = button === before;
    const cursor = up ? older().nextCursor : cursors.at(-3);
    if (!up && pinned && cursors.length === 1) {
      reset();
      repaint();
      box.scrollTop = box.scrollHeight;
      return;
    }
    const request = { button };
    pending = request;
    button.title = "";
    controls();
    try {
      const page = cursor == null ? tail : await load(cursor);
      if (
        !box.isConnected ||
        pending !== request ||
        (!manual && !atEdge(button))
      )
        return;
      // Measure the first turn shared by the old and new windows. Using the
      // total scroll height would include the page evicted at the opposite edge.
      const shared = up ? older() : newer();
      const marker = () =>
        [...box.querySelectorAll(".turnAnchor")].find(
          (node) => node.dataset.turn === shared.turns[0]?.id,
        );
      const y = marker()?.getBoundingClientRect().top;
      if (up) {
        cursors.push(cursor);
        next = cursors.length === 1 ? null : shared;
        previous = page;
      } else {
        cursors.pop();
        previous = shared;
        next = cursors.length === 1 ? null : page;
      }
      controls();
      repaint();
      const newY = marker()?.getBoundingClientRect().top;
      if (y != null && newY != null) box.scrollTop += newY - y;
    } catch (error) {
      if (pending === request && box.isConnected)
        button.title = localError(error.message);
    } finally {
      if (pending === request) {
        pending = null;
        controls();
      }
    }
  }
  before.onclick = () => move(before, true);
  after.onclick = () => move(after, true);
  box.addEventListener(
    "scroll",
    () => {
      if (box.scrollHeight <= box.clientHeight + 1) return;
      if (atEdge(before)) void move(before);
      else if (atEdge(after)) void move(after);
    },
    { passive: true },
  );

  return {
    atLatest,
    update(page) {
      if (tail && tail.epoch !== page.epoch) reset();
      // Preserve the page boundary if the desktop writes another turn
      // while the user is reading older pages.
      if (tail && tail.turns[0]?.id !== page.turns[0]?.id) {
        if (previous && (!atLatest() || !atEdge(after))) pinned ??= tail;
        else reset();
      }
      tail = page;
      controls();
    },
    latest() {
      const paged = !!previous;
      reset();
      if (paged) repaint();
    },
    visible() {
      const recent = newer();
      const turns = new Map();
      for (const turn of [...(previous?.turns ?? []), ...recent.turns])
        turns.set(turn.id ?? turn, turn);
      return {
        turns: [...turns.values()],
        live: atLatest() ? tail.live : null,
      };
    },
  };
}
