import { tr } from "../../shared/i18n/index.js";
import { icon } from "../../shared/icons.js";

const prefixSize = 16 * 1024;

// Only the validated, same-origin link for an auto-generated input.txt is
// eligible. Never interpret the file's contents as markup or as a path.
async function readInput(href, full) {
  const response = await fetch(href, {
    headers: full ? {} : { Range: "bytes=0-" + (prefixSize - 1) },
  });
  if (!response.ok) throw Error();
  const size = response.headers.get("Content-Range")?.split("/")[1];
  const partial = Number(size) > prefixSize;
  // A byte range can end in the middle of a UTF-8 character.
  const text = new TextDecoder().decode(await response.arrayBuffer(), {
    stream: partial,
  });
  return { text, partial };
}

function isLong(body) {
  return (
    body.offsetHeight > 15 * parseFloat(getComputedStyle(body).lineHeight) + 1
  );
}

// The viewport clips the text, while the inner element always measures its
// natural height, including soft wraps after font or panel width changes.
export function bindInputBubbles(root, sources) {
  const previous = root.inputStates;
  const states = (root.inputStates = new Map());
  root.inputObserver?.disconnect();
  const controls = new Map();
  function measure(bodies) {
    // Batch layout reads before changing the height of any bubble.
    const heights = bodies.map(isLong);
    bodies.forEach((body, i) => controls.get(body)(heights[i]));
  }
  const observer = (root.inputObserver = new ResizeObserver((entries) =>
    measure(entries.map(({ target }) => target)),
  ));
  const history = root.closest(".history");
  for (const clip of root.querySelectorAll(".userText")) {
    const body = clip.firstElementChild;
    const id = clip.dataset.inputKey;
    const file = clip.parentElement.querySelector(".userInputFile");
    const href = file?.querySelector("a.userFile")?.getAttribute("href");
    const source = sources?.get(id);
    // Retain only visible message state across timeline replacements.
    const key = href ?? source ?? id;
    const state = previous?.get(key) ?? { expanded: false };
    states.set(key, state);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toggleInput";
    button.innerHTML = "<span></span>" + icon("right");
    clip.after(button);

    function display(tall) {
      const foldable = tall || !!state.data?.partial;
      button.hidden = !foldable;
      clip.classList.toggle("collapsed", foldable && !state.expanded);
      button.setAttribute("aria-expanded", String(state.expanded));
      button.firstElementChild.textContent = state.expanded
        ? tr("收合")
        : tr("展開全文");
    }

    async function load(full) {
      button.disabled = true;
      try {
        state.pending ??= readInput(href, full);
        const data = await state.pending;
        if (!clip.isConnected) return;
        const bottom =
          !state.expanded &&
          history.scrollHeight - history.scrollTop - history.clientHeight < 90;
        if (data.partial) state.preview = data;
        state.data = data;
        body.textContent = data.text;
        display(isLong(body));
        if (bottom) history.scrollTop = history.scrollHeight;
      } catch {
        if (!clip.isConnected) return;
        // Retain the saved excerpt and download link if the original moved.
        state.expanded = false;
        display(isLong(body));
        if (full) button.firstElementChild.textContent = tr("[無法預覽附件]");
      } finally {
        state.pending = null;
        button.disabled = false;
      }
    }

    button.onclick = () => {
      state.expanded = !state.expanded;
      // Release large originals on collapse so a streamed update never
      // has to lay out thousands of hidden lines again.
      if (!state.expanded && state.preview) {
        state.data = state.preview;
        body.textContent = state.preview.text;
      } else if (state.data?.partial) {
        if (href) return load(true);
        body.textContent = state.expanded ? source.text : state.data.text;
      }
      display(isLong(body));
      if (!state.expanded) button.scrollIntoView({ block: "nearest" });
    };

    if (file && source) {
      state.data ??= {
        text: source.text.slice(0, prefixSize),
        partial: source.text.length > prefixSize,
      };
      body.textContent = state.expanded ? source.text : state.data.text;
    }
    if (href) {
      if (state.data) body.textContent = state.data.text;
      if (!state.data || state.pending) void load(false);
    }
    controls.set(body, display);
    observer.observe(body);
  }
  measure([...controls.keys()]);
}
