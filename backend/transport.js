import { desktopPath } from "../shared/runtime-paths.js";
import WebSocket from "ws";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import net from "node:net";
export const directory = desktopPath(os.homedir());
export const testSocket = process.env.MANYSTRIDE_TEST_SOCKET;
export const endpoint = testSocket || path.join(directory, "desktop.sock");
export function openSocket(file = endpoint) {
  const socket = fs.realpathSync(file);
  const info = fs.statSync(socket);
  if (!info.isSocket() || info.uid !== process.getuid())
    throw Error("無效的 Codex 連接點");
  // Pass the raw path to node:net. URL parsing would encode spaces and
  // Unicode and interpret : ? # as delimiters in real directory names.
  return new WebSocket("ws://localhost/", {
    createConnection: () => net.createConnection({ path: socket }),
    handshakeTimeout: 4000,
    perMessageDeflate: false,
  });
}
