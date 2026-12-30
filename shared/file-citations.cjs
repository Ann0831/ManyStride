// Used by both the browser and the server's conversation-link check.
function codexFileCitations(md) {
  md.inline.ruler.before("escape", "codex_file", (state, silent) => {
    const { src, pos, posMax } = state;
    if (state.linkLevel || src[pos] !== ":") return false;
    const match = /^::?codex-file-citation\{((?:[^"{}\n]|"[^"\n]*")*)\}/.exec(
      src.slice(pos, posMax),
    );
    if (!match) return false;
    const attrs = match[1].matchAll(/([\w-]+)\s*=\s*"([^"]*)"/g);
    let path;
    for (const [, key, value] of attrs) {
      if (key === "path") path = value;
    }
    if (
      !path ||
      !/\.(pptx|html?|mp4|webm|mov|png|jpe?g|webp|gif|svg|txt|md|markdown)$/i.test(
        path,
      )
    )
      return false;
    if (path.startsWith("//") || /^[a-z][\w+.-]*:/i.test(path)) return false;

    // A citation contains a filesystem path, not a URL. Keep literal #, ? and %.
    if (!silent) {
      const href = path.split("/").map(encodeURIComponent).join("/");
      state.push("link_open", "a", 1).attrSet("href", href);
      state.push("text", "", 0).content = path.split("/").pop();
      state.push("link_close", "a", -1);
    }
    state.pos += match[0].length;
    return true;
  });
}

if (typeof module !== "undefined") module.exports = codexFileCitations;
