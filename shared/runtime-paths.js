import fs from "node:fs";
import path from "node:path";

// Keep existing paths stable: live desktop sockets, attachment references and
// project skill links can outlive both the launcher and the checkout.
export function storagePath(parent, name, legacy) {
  const current = path.join(parent, name);
  if (fs.lstatSync(current, { throwIfNoEntry: false })) return current;
  const previous = path.join(parent, legacy);
  return fs.lstatSync(previous, { throwIfNoEntry: false })?.isDirectory()
    ? previous
    : current;
}

export const runtimePath = (parent) =>
  storagePath(parent, "ManyStride", "Parallel");
export const desktopPath = (home) =>
  storagePath(home, ".codex-manystride", ".codex-parallel");
