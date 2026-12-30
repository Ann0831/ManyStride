import { open, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { isUtf8 } from "node:buffer";
import { isAbsolute, resolve, sep, parse } from "node:path";
import { homedir } from "node:os";
import { resolveImage, temporaryImage } from "./local-html.js";

// Resolve only actual user attachments. Never accept a path from the browser,
// assistant text, or a Markdown image link.
export async function localImage(thread, itemId, index) {
  if (
    typeof itemId !== "string" ||
    !itemId ||
    !Number.isInteger(index) ||
    index < 0
  )
    throw Error("無效的圖片附件");
  const message = thread.turns
    .flatMap((t) => t.items)
    .find((i) => i.type === "userMessage" && i.id === itemId);
  const part = message?.content?.[index];
  if (part?.type !== "localImage" || !part.path || !isAbsolute(part.path))
    throw Error("找不到這段對話的圖片附件");
  return readImage(part.path);
}

// A path supplied by the browser is never sufficient to read a local file.
// Citations must match this conversation, native paths come only from Codex.
export async function agentImage(thread, { href, itemId, documentHref }) {
  if (href !== undefined) {
    const file = await resolveImage(thread, href, documentHref);
    return readImage(file, /\.svg$/i.test(file));
  }
  if (typeof itemId !== "string" || !itemId) throw Error("無效的圖片附件");
  const matches = (i) =>
    i.id === itemId && (i.type === "imageView" || i.type === "imageGeneration");
  const turn = thread.turns.findLast((t) => t.items.some(matches));
  const item = turn?.items.findLast(matches);
  const generated = item?.type === "imageGeneration";
  if (
    generated &&
    typeof item.result === "string" &&
    item.result.length <= 16000100
  ) {
    const bytes = Buffer.from(
      item.result.replace(/^data:image\/(png|jpeg|webp|gif);base64,/i, ""),
      "base64",
    );
    if (bytes.length && bytes.length <= 12000000) {
      const image = asImage(bytes);
      if (image) return image;
    }
  }
  const source = generated ? item.savedPath : item?.path;
  if (!source || !thread.cwd) throw Error("無效的圖片附件");
  const file = await realpath(resolve(thread.cwd, source));
  const roots = [await realpath(thread.cwd)];
  if (generated)
    roots.push(
      resolve(
        process.env.CODEX_HOME || resolve(homedir(), ".codex"),
        "generated_images",
      ),
    );
  if (
    !roots.some(
      (root) => root !== parse(root).root && file.startsWith(root + sep),
    ) &&
    (await temporaryImage([turn], source)) !== file
  )
    throw Error("無效的圖片附件");
  return readImage(file);
}
async function readImage(path, svg = false) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 12_000_000)
      throw Error("圖片過大或無法讀取");
    const bytes = await file.readFile();
    const result = asImage(bytes, svg);
    if (!result) throw Error("無法預覽此圖片格式");
    return result;
  } finally {
    await file.close();
  }
}
// Sniff the SVG root without expanding XML entities. The preview is an <img>
// data URL only, never HTML or a navigable document on the application origin.
function isSvg(bytes) {
  if (!isUtf8(bytes)) return false;
  let xml = bytes.toString("utf8").trimStart();
  const preamble =
    /^(?:<\?xml\s[^?]*\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg\b[^<>]*>)/;
  let match;
  while ((match = preamble.exec(xml)))
    xml = xml.slice(match[0].length).trimStart();
  const root = /^<svg\s[^>]*>/.exec(xml)?.[0];
  return (
    root &&
    /\sxmlns\s*=\s*(["'])http:\/\/www\.w3\.org\/2000\/svg\1/.test(root) &&
    (root.endsWith("/>") || /<\/svg\s*>/.test(xml))
  );
}
function asImage(bytes, svg = false) {
  if (svg && !isSvg(bytes)) return null;
  const prefix = bytes.subarray(0, 12).toString("hex");
  const mime = svg
    ? "svg+xml"
    : prefix.startsWith("89504e470d0a1a0a")
      ? "png"
      : prefix.startsWith("ffd8ff")
        ? "jpeg"
        : /^52494646.{8}57454250/.test(prefix)
          ? "webp"
          : /^474946383[79]61/.test(prefix)
            ? "gif"
            : null;
  if (!mime) return null;
  return {
    url: "data:image/" + mime + ";base64," + bytes.toString("base64"),
  };
}
