import fs from "node:fs/promises";
import { buffer } from "node:stream/consumers";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import MarkdownIt from "markdown-it";
import codexFileCitations from "../shared/file-citations.cjs";

const md = new MarkdownIt().use(codexFileCitations);
const validLink = md.validateLink;
md.validateLink = (href) => validLink(href) || /^file:\/\/\//i.test(href);

function references(text, href, media) {
  return md
    .parse(text, {})
    .some((token) =>
      token.children?.some(
        (child) =>
          (child.type === "link_open" && child.attrGet("href") === href) ||
          (media && child.type === "image" && child.attrGet("src") === href),
      ),
    );
}

function linked(thread, href, media) {
  for (const turn of [...thread.turns].reverse()) {
    for (const item of turn.items) {
      if (!["agentMessage", "plan"].includes(item.type) || !item.text) continue;
      if (references(item.text, href, media)) return true;
    }
  }
  return false;
}

async function resolveLink(thread, href, extension, label, media = false) {
  if (typeof href !== "string" || !thread?.cwd || !linked(thread, href, media))
    throw Error(`找不到這段對話中的 ${label} 連結，請重新整理。`);
  return projectFile(thread.cwd, href, extension, label);
}

async function projectFile(
  cwd,
  href,
  extension,
  label,
  base = pathToFileURL(cwd + path.sep),
) {
  const root = await fs.realpath(cwd);
  const url = new URL(href, base);
  if (
    url.protocol !== "file:" ||
    url.host ||
    href.startsWith("//") ||
    root === path.parse(root).root
  )
    throw Error(`只支援此專案內的本機 ${label} 檔案。`);
  const target = fileURLToPath(url);
  if (!extension.test(target)) throw Error(`請選擇 ${label} 檔案。`);
  let real;
  try {
    real = await fs.realpath(target);
  } catch (e) {
    if (e.code === "ENOENT")
      throw Error(`找不到 ${label} 檔案，可能已移動或刪除。`);
    throw Error(`無法讀取 ${label} 檔案，請檢查檔案權限。`);
  }
  if (
    !real.startsWith(root + path.sep) ||
    !extension.test(real) ||
    !(await fs.stat(real)).isFile()
  )
    throw Error(`只允許開啟此專案內的 ${label} 檔案。`);
  return { real, url };
}

export async function resolveVideo(thread, href) {
  const format =
    typeof href === "string" &&
    href
      .split(/[?#]/, 1)[0]
      .match(/\.(mov|webm)$/i)?.[1]
      .toUpperCase();
  return (
    await resolveLink(thread, href, /\.(mp4|webm|mov)$/i, format || "MP4", true)
  ).real;
}

const imageFile = /\.(png|jpe?g|gif|webp|svg)$/i;
const markdownFile = /\.(md|markdown)$/i;

// A temporary screenshot needs two independent records in the same turn:
// a native Codex image item and an explicit absolute link in the reply.
export async function temporaryImage(turns, source, href) {
  if (!path.isAbsolute(source) || !/\.(png|jpe?g|gif|webp)$/i.test(source))
    return;
  const links = href
    ? [href]
    : [md.normalizeLink(source), pathToFileURL(source).href];
  const verified = turns.some(
    ({ items }) =>
      items.some(
        (item) =>
          (item.type === "imageView" && item.path === source) ||
          (item.type === "imageGeneration" && item.savedPath === source),
      ) &&
      items.some(
        (item) =>
          item.type === "agentMessage" &&
          item.text &&
          links.some((link) => references(item.text, link, true)),
      ),
  );
  if (!verified) return;
  // Allow the OS alias /tmp -> /private/tmp, never a symlink below it.
  for (const base of new Set([tmpdir(), "/tmp"])) {
    const root = await fs.realpath(base).catch(() => null);
    if (!root || root === path.parse(root).root) continue;
    for (const prefix of [path.resolve(base), root]) {
      if (!source.startsWith(prefix + path.sep)) continue;
      const file = path.resolve(root, source.slice(prefix.length + 1));
      if (
        file.startsWith(root + path.sep) &&
        (await fs.realpath(source).catch(() => null)) === file
      )
        return file;
    }
  }
}

export async function resolveImage(thread, href, documentHref) {
  if (documentHref === undefined) {
    if (
      thread?.cwd &&
      typeof href === "string" &&
      /^(?:file:\/\/)?\/(?!\/)/i.test(href)
    ) {
      const source = fileURLToPath(new URL(href, "file:///"));
      const file = await temporaryImage(thread.turns, source, href);
      if (file) return file;
    }
    return (await resolveLink(thread, href, imageFile, "圖片", true)).real;
  }
  // Only a Markdown document cited in this thread can supply image links.
  // Resolve them relative to the document, still confined to the same project.
  const doc = await resolveLink(thread, documentHref, markdownFile, "Markdown");
  if (
    typeof href !== "string" ||
    !references(await readUtf8(doc.real, "Markdown"), href, true)
  )
    throw Error("找不到這段對話中的圖片連結，請重新整理。");
  return (await projectFile(thread.cwd, href, imageFile, "圖片", doc.url)).real;
}

export async function openPresentation(
  thread,
  href,
  launch = promisify(execFile),
) {
  const { real } = await resolveLink(thread, href, /\.pptx$/i, "PPTX");
  try {
    await launch("/usr/bin/open", [real], { timeout: 10000 });
  } catch {
    throw Error("無法開啟簡報，請確認 Mac 已安裝 Keynote 或 PowerPoint。");
  }
}

export async function readText(thread, href) {
  const markdown =
    typeof href === "string" && markdownFile.test(href.split(/[?#]/, 1)[0]);
  const label = markdown ? "Markdown" : "TXT";
  const { real, url } = await resolveLink(
    thread,
    href,
    markdown ? markdownFile : /\.txt$/i,
    label,
  );
  return {
    name: path.basename(fileURLToPath(url)),
    text: await readUtf8(real, label),
  };
}

async function readUtf8(real, label) {
  const limit = 2 * 1024 * 1024;
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  let file, bytes;
  try {
    file = await fs.open(real, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    if (!(await file.stat()).isFile()) throw Error();
    // The end offset is inclusive. Read at most one byte beyond the preview limit.
    bytes = await buffer(file.createReadStream({ end: limit }));
  } catch {
    throw Error(`無法讀取 ${label} 檔案，請檢查檔案權限。`);
  } finally {
    await file?.close();
  }
  if (bytes.length > limit) throw Error("文字檔超過 2 MiB，無法預覽。");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw Error("此文字檔不是 UTF-8 格式，無法預覽。");
  }
}

export async function resolveHtml(thread, href) {
  const { real, url } = await resolveLink(thread, href, /\.html?$/i, "HTML");
  const dest = pathToFileURL(real);
  dest.search = url.search;
  dest.hash = url.hash;
  return dest.href;
}
export async function openHtml(thread, href, launch = promisify(execFile)) {
  const url = await resolveHtml(thread, href);
  try {
    await launch("/usr/bin/open", [url], {
      timeout: 10000,
    });
  } catch {
    throw Error("無法開啟本機 HTML，請檢查預設應用程式。");
  }
}
