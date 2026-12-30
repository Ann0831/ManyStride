// The overview can be replaced by a state poll during a drag. Capture on
// the persistent view and identify the project by path, not its live thread.
export function installProjectReorder({ view, listen, signal, move }) {
  const selector = ".card[data-project]";
  let drag;

  listen(view, "keydown", (e) => {
    if (
      !e.target.closest(".projectGrip") ||
      drag ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey
    )
      return;
    const card = e.target.closest(selector);
    const grid = card.parentElement;
    const columns =
      getComputedStyle(grid).gridTemplateColumns.split(" ").length;
    const step = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      ArrowDown: columns,
    }[e.key];
    if (!step) return;
    e.preventDefault();
    const cards = [...grid.children];
    const target = cards[cards.indexOf(card) + step];
    if (!target) return;
    move({ dir: card.dataset.project, target: target.dataset.project });
    document.activeElement?.scrollIntoView({ block: "nearest" });
  });

  listen(view, "pointerdown", (e) => {
    if (
      drag ||
      !e.isPrimary ||
      e.button !== 0 ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      e.altKey
    )
      return;
    const card = e.target.closest(selector);
    if (!card?.querySelector(".projectGrip")) return;
    if (!e.target.closest(".projectGrip")) {
      // Leave touch scrolling and the card's other controls alone.
      if (
        e.pointerType !== "mouse" ||
        e.target.closest("a, .actions, button:not([data-action=project])")
      )
        return;
      // The preview fills spare grid space. Keep its text selectable while
      // still allowing drags from blank space in the middle of the card.
      const preview = e.target.closest("p");
      if (preview) {
        const range = document.createRange();
        range.selectNodeContents(preview);
        for (const rect of range.getClientRects())
          if (inside(rect, e.clientX, e.clientY)) return;
      }
    }
    drag = {
      id: e.pointerId,
      dir: card.dataset.project,
      source: card,
      animations: [],
      x: e.clientX,
      y: e.clientY,
    };
  });

  function inside(rect, x, y) {
    return (
      x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
    );
  }

  function lift() {
    const { source, x, y } = drag;
    const rect = source.getBoundingClientRect();
    const zoom = Number(getComputedStyle(source.parentElement).zoom) || 1;
    drag.zoom = zoom;
    drag.offsetX = x - rect.left;
    drag.offsetY = y - rect.top;

    // Keep the full card at its original size, even if the destination row
    // has a taller preview or the workspace refreshes while dragging.
    const copy = source.cloneNode(true);
    copy.removeAttribute("data-project");
    copy.removeAttribute("data-id");
    copy.inert = true;
    copy.classList.add("projectLift");
    copy.style.zoom = zoom;
    copy.style.width = rect.width / zoom + "px";
    copy.style.height = rect.height / zoom + "px";
    if (getComputedStyle(source).display === "grid") {
      // A detached card no longer inherits the parent grid's subgrid tracks.
      copy.style.display = "grid";
      copy.style.gridTemplateRows = [...source.children]
        .map((row) =>
          row.matches("p")
            ? "1fr"
            : row.getBoundingClientRect().height / zoom + "px",
        )
        .join(" ");
    }
    drag.copy = document.body.appendChild(copy);
    source.classList.add("projectSlot");
  }

  function mountSlots() {
    drag.cards = [...view.querySelectorAll(selector)];
    drag.source = drag.cards.find((card) => card.dataset.project === drag.dir);
    if (!drag.source) return false;
    if (drag.copy) drag.source.classList.add("projectSlot");
    drag.index = drag.cards.indexOf(drag.source);
    // Hit-test the original grid slots. A moving neighbour must never
    // change the target underneath a stationary pointer.
    drag.slots = drag.cards.map((card) => card.getBoundingClientRect());
    drag.scrollTop = view.scrollTop;
    return true;
  }

  function slotAt(x, y) {
    if (!inside(view.getBoundingClientRect(), x, y)) return -1;
    const gridY = y + view.scrollTop - drag.scrollTop;
    return drag.slots.findIndex((rect) => inside(rect, x, gridY));
  }

  function shiftTo(index, animate) {
    const { cards, source, zoom } = drag;
    const before =
      animate && !matchMedia("(prefers-reduced-motion: reduce)").matches
        ? cards.map((card) => card.getBoundingClientRect())
        : null;
    for (const animation of drag.animations) animation.cancel();
    drag.animations = [];
    drag.index = index;
    // Only preview the order here. The store is written once on drop.
    const order = cards.filter((card) => card !== source);
    order.splice(index, 0, source);
    order.forEach((card, i) => (card.style.order = i));
    if (!before) return;
    const after = cards.map((card) => card.getBoundingClientRect());
    cards.forEach((card, i) => {
      if (card === source) return;
      const x = (before[i].left - after[i].left) / zoom;
      const y = (before[i].top - after[i].top) / zoom;
      if (!x && !y) return;
      drag.animations.push(
        card.animate(
          [
            { transform: "translate(" + x + "px," + y + "px)" },
            { transform: "none" },
          ],
          { duration: 180, easing: "ease-out" },
        ),
      );
    });
  }

  function paint() {
    const { x, y, zoom, offsetX, offsetY, copy } = drag;
    if (view.hidden || document.querySelector("dialog[open]")) return cancel();
    const remount = !drag.source.isConnected;
    const previous = drag.index;
    if (remount && !mountSlots()) return cancel();
    copy.style.transform =
      "translate(" +
      (x - offsetX) / zoom +
      "px," +
      (y - offsetY) / zoom +
      "px)";
    const index = slotAt(x, y);
    // Restore the preview after a refresh without replaying the slide.
    const next = index >= 0 ? index : previous;
    if (next !== drag.index) shiftTo(next, !remount);
    // Continue scrolling even when the pointer is held still at the edge.
    const rect = view.getBoundingClientRect();
    if (inside(rect, x, y)) {
      const edge =
        Math.max(0, y - rect.bottom + 56) - Math.max(0, rect.top + 56 - y);
      if (edge) view.scrollTop += edge / 4;
    }
    drag.frame = requestAnimationFrame(paint);
  }

  listen(document, "pointermove", (e) => {
    if (drag?.id !== e.pointerId) return;
    if (!drag.copy) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      // Only capture after crossing the threshold. Ordinary clicks still
      // reach the title, while a drag's release cannot navigate to a card.
      view.setPointerCapture(e.pointerId);
      view.classList.add("reorderingProjects");
      if (!mountSlots()) return cancel();
      lift();
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (!drag.frame) paint();
  });

  function cancel() {
    if (!drag) return;
    cancelAnimationFrame(drag.frame);
    drag.copy?.remove();
    for (const animation of drag.animations) animation.cancel();
    for (const card of drag.cards ?? []) card.style.removeProperty("order");
    drag.source?.classList.remove("projectSlot");
    view.classList.remove("reorderingProjects");
    drag = null;
  }
  listen(document, "pointerup", (e) => {
    if (drag?.id !== e.pointerId) return;
    if (drag.copy && !drag.source.isConnected && !mountSlots()) return cancel();
    const { dir, copy, cards } = drag;
    const target = copy && cards[slotAt(e.clientX, e.clientY)];
    cancel();
    if (target && view.contains(target) && target.dataset.project !== dir)
      move({ dir, target: target.dataset.project });
  });
  listen(document, "pointercancel", (e) => {
    if (e.pointerId === drag?.id) cancel();
  });
  listen(view, "lostpointercapture", (e) => {
    if (e.target === view && e.pointerId === drag?.id) cancel();
  });
  listen(document, "keydown", (e) => {
    if (e.key === "Escape") cancel();
  });
  listen(window, "blur", cancel);
  listen(window, "resize", cancel);
  signal.addEventListener("abort", cancel, { once: true });
}
