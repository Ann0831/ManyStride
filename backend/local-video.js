import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { pipeline } from "node:stream/promises";
import { resolveVideo } from "./local-html.js";

// Only the same-origin POST can grant access. The player uses this opaque
// address for subsequent range requests without reloading the conversation.
const videos = new Map();
export async function prepareVideo(thread, href) {
  const path = await resolveVideo(thread, href);
  const { dev, ino, size } = await stat(path);
  if (!size) throw Error("影片檔案是空的。");
  const url = "/video/" + randomUUID();
  if (videos.size >= 64) videos.delete(videos.keys().next().value);
  videos.set(url, { path, dev, ino, size });
  setTimeout(() => videos.delete(url), 3600000).unref();
  return { url, name: basename(path) };
}

function byteRange(header, size) {
  if (!header) return [0, size - 1];
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match) return null;
  const [, first, last] = match;
  if (!first)
    return Number(last) > 0
      ? [Math.max(0, size - Number(last)), size - 1]
      : null;
  const start = Number(first);
  const end = last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? [start, end] : null;
}

export async function streamVideo(req, res) {
  const video = videos.get(req.url);
  if (!video) return res.writeHead(404).end();
  return streamFile(req, res, video);
}

export async function streamFile(req, res, video, contentType) {
  const { size } = video;
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const range = req.headers.range;
  const bytes = byteRange(range, size);
  if (!bytes)
    return res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
  const [start, end] = bytes;
  let file;
  try {
    file = await open(
      video.path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.dev !== video.dev ||
      info.ino !== video.ino ||
      info.size !== size
    )
      return res.writeHead(410).end();
    const type = { ".webm": "video/webm", ".mov": "video/quicktime" }[
      extname(video.path).toLowerCase()
    ];
    res.setHeader("Content-Type", contentType || type || "video/mp4");
    res.setHeader("Content-Length", end - start + 1);
    if (range) res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    res.writeHead(range ? 206 : 200);
    if (req.method === "HEAD") return res.end();
    await pipeline(file.createReadStream({ start, end }), res);
  } catch {
    if (!res.headersSent && !res.destroyed) res.writeHead(404).end();
    else res.destroy();
  } finally {
    await file?.close();
  }
}
