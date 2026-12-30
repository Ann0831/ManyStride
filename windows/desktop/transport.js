import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";

// Published only after the desktop's own initialize response. The launcher
// creates this directory with an explicit Windows ACL for the current SID.
export const endpoint = path.join(
  process.env.MANYSTRIDE_PRIVATE_DIR ||
    path.join(process.env.LOCALAPPDATA || process.cwd(), "ManyStride", "private"),
  "desktop.json",
);
export function readEndpoint(file = endpoint) {
  const { port, token, owner } = JSON.parse(fs.readFileSync(file, "utf8"));
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    typeof token !== "string" ||
    !/^[a-f0-9]{64}$/.test(token) ||
    !Number.isInteger(owner) ||
    owner < 1
  )
    throw Error("Invalid desktop endpoint");
  process.kill(owner, 0);
  return { port, token, owner };
}
export function available() {
  if (!process.env.MANYSTRIDE_PRIVATE_DIR) return false;
  try {
    return !!readEndpoint();
  } catch {
    return false;
  }
}
export function socketFor({ port, token }) {
  return new WebSocket("ws://127.0.0.1:" + port + "/", {
    headers: { Authorization: "Bearer " + token },
    handshakeTimeout: 4000,
    perMessageDeflate: false,
    followRedirects: false,
  });
}
export function openSocket(file = endpoint) {
  return socketFor(readEndpoint(file));
}
