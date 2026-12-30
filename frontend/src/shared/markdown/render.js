import MarkdownIt from "markdown-it";
import katex from "katex";
import codexFileCitations from "../../../../shared/file-citations.cjs";
import { esc } from "../dom.js";
import { tr } from "../i18n/index.js";
import {
  imageButton,
  imageData,
  localMediaKind,
  mediaLinkOpen,
} from "../media/preview.js";

export const md = new MarkdownIt({ breaks: true }).use(codexFileCitations);
export const userText = new MarkdownIt("zero");

// Parse before Markdown consumes TeX backslashes, underscores and line breaks.
const mathPairs = new Map([
  ["\\(", "\\)"],
  ["\\[", "\\]"],
  ["$$", "$$"],
  ["$", "$"],
]);

function inlineMath(state, silent) {
  const { src, pos, posMax } = state;
  if (src[pos] !== "\\" && src[pos] !== "$") return false;
  const open =
    src[pos] === "$" && src[pos + 1] !== "$" ? "$" : src.slice(pos, pos + 2);
  const close = mathPairs.get(open);
  const start = pos + open.length;
  if (!close || (open === "$" && /\s/.test(src[start]))) return false;
  let end = src.indexOf(close, start);
  while (end >= 0 && src[end - 1] === "\\")
    end = src.indexOf(close, end + close.length);
  if (end <= start || end + close.length > posMax) return false;
  const tex = src.slice(start, end);
  if (open === "$" && (/\s$|\n/.test(tex) || /\d/.test(src[end + 1])))
    return false;
  if (!silent) {
    const token = state.push("formula", "", 0);
    token.content = tex;
    token.markup = open;
  }
  state.pos = end + close.length;
  return true;
}

function blockMath(state, start, end, silent) {
  const from = state.bMarks[start] + state.tShift[start];
  const open = state.src.slice(from, from + 2);
  if (open !== "\\[" && open !== "$$") return false;
  const stop = state.src.indexOf(mathPairs.get(open), from + 2);
  if (stop < 0 || stop >= state.eMarks[end - 1]) return false;
  let line = start;
  while (line < end && state.eMarks[line] < stop + 2) line++;
  if (line === end || state.src.slice(stop + 2, state.eMarks[line]).trim())
    return false;
  if (silent) return true;
  const token = state.push("formula", "", 0);
  token.content = state.src.slice(from + 2, stop);
  token.markup = open;
  token.map = [start, line + 1];
  state.line = line + 1;
  return true;
}

const formulas = new Map();
export function renderMath(token, compact = false) {
  const displayMode =
    !compact && (token.markup === "\\[" || token.markup === "$$");
  const tex = token.content.trim();
  const key = (displayMode ? "block" : "inline") + tex;
  if (formulas.has(key)) return formulas.get(key);
  let html;
  try {
    html = katex.renderToString(tex, {
      displayMode,
      throwOnError: true,
      trust: false,
      maxSize: 20,
      maxExpand: 1000,
    });
  } catch {
    return (
      '<code class="mathFallback">' +
      esc(token.markup + token.content + mathPairs.get(token.markup)) +
      "</code>"
    );
  }
  if (formulas.size >= 256) formulas.delete(formulas.keys().next().value);
  formulas.set(key, html);
  return html;
}

md.inline.ruler.before("escape", "formula", inlineMath);
md.block.ruler.before("fence", "formula", blockMath, { alt: ["paragraph"] });
md.renderer.rules.formula = (tokens, i, options, env) =>
  renderMath(tokens[i], env?.compact);
userText.inline.ruler.before("text", "formula", inlineMath);
userText.renderer.rules.formula = md.renderer.rules.formula;

const validLink = md.validateLink;
md.validateLink = (href) => validLink(href) || /^file:\/\/\//i.test(href);

md.renderer.rules.image = (tokens, i, options, env) => {
  const src = tokens[i].attrGet("src");
  if (!env?.compact) {
    const label = tokens[i].content;
    const nested =
      tokens[i].level &&
      tokens
        .slice(0, i)
        .reduce(
          (depth, t) =>
            depth +
            (t.type === "link_open" ? 1 : t.type === "link_close" ? -1 : 0),
          0,
        ) > 0;
    if (imageData.test(src))
      return nested
        ? '<img alt="' + esc(label) + '" src="' + esc(src) + '">'
        : imageButton(src, label || tr("圖片"));
    const kind = localMediaKind(src);
    if (kind && !nested && (!env?.documentPreview || kind === "image"))
      return (
        mediaLinkOpen(kind, src, true) +
        esc(label || (kind === "image" ? tr("圖片") : tr("影片預覽"))) +
        "</a>"
      );
  }
  return tr("[圖片]");
};

md.renderer.rules.link_open = (tokens, i, options, env) => {
  const url = tokens[i].attrGet("href");
  if (/^https?:\/\//i.test(url))
    return (
      '<a target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">'
    );
  const media = localMediaKind(url);
  if (media === "image") return mediaLinkOpen(media, url);
  // A previewed document cannot grant permission to launch further local files.
  if (env?.documentPreview) return "<a>";
  if (media && !env?.compact) return mediaLinkOpen(media, url);
  const ext = url
    .split(/[?#]/, 1)[0]
    .match(/\.(html?|mp4|txt|md|markdown|pptx)$/i)?.[1]
    .toLowerCase();
  if (
    ext &&
    !url.startsWith("//") &&
    (!/^[a-z][a-z0-9+.-]*:/i.test(url) || /^file:\/\/\//i.test(url))
  ) {
    const [kind, title] = {
      html: ["html", tr("開啟本機 HTML")],
      htm: ["html", tr("開啟本機 HTML")],
      mp4: ["video", tr("播放或下載 MP4")],
      pptx: ["presentation", tr("用 Mac 的預設程式開啟簡報")],
    }[ext] || ["text", tr("預覽文字檔")];
    return (
      '<a href="#" data-' +
      kind +
      '="' +
      esc(url) +
      '" title="' +
      esc(title) +
      '">'
    );
  }
  return "<a>";
};
