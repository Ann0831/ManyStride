import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import brand from "../shared/brand.json" with { type: "json" };

export const root = fileURLToPath(new URL("../", import.meta.url));

// Project files identify the OS. Desktop shortcuts keep the product name.
export function launcherSuffix(extension, mock = false) {
  const prefix = mock ? "-Mock" : "";
  if (extension === "command") return prefix + "-macOS.command";
  if (extension === "cmd") return prefix + "-Windows.cmd";
  throw Error("Unsupported launcher extension: " + extension);
}

export function launcherName(name = brand.name) {
  // One portable filename component. Never interpret a display name as a path.
  if (
    typeof name !== "string" ||
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]*$/u.test(name) ||
    /[. ]$/.test(name) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name) ||
    Buffer.byteLength(name + launcherSuffix("command", true)) > 255
  )
    throw Error("Invalid launcher name in shared/brand.json");
  return name;
}

// Old launchers are removed during a rename. Keep their names for identifying
// stale desktop links, including when an installation skips a release.
export function readBrand(directory) {
  const file = path.join(directory, "shared/brand.json");
  if (!fs.lstatSync(file).isFile()) throw Error("Not a regular file: " + file);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function previousNames(config, current) {
  const names = (config.previousNames ?? []).map((name) => launcherName(name));
  return [...new Set(names)].filter(
    (name) => name.toLowerCase() !== current.toLowerCase(),
  );
}
