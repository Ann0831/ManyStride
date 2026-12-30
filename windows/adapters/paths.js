import fs from "node:fs";
import path from "node:path";

// Preserve display casing from the filesystem. Never fold two distinct project roots
// into one for authorization (Windows allows per-directory case sensitivity).
export function projectPath(dir) {
  if (process.platform !== "win32" || !dir || !path.isAbsolute(dir)) return dir;
  if (/^\\\\\?\\[a-z]:\\/i.test(dir)) dir = dir.slice(4);
  const normal = path.resolve(dir);
  try {
    return fs.realpathSync.native(normal);
  } catch {
    return normal;
  }
}
export function localProject(dir) {
  if (
    process.platform === "win32" &&
    (typeof dir !== "string" ||
      !/^[a-z]:[\\/]/i.test(dir) ||
      dir.slice(2).includes(":"))
  )
    throw Error("請輸入資料夾");
  return fs.realpathSync.native(dir);
}
export function localTarget(target) {
  if (
    process.platform === "win32" &&
    (!/^[a-z]:\\/i.test(target) ||
      target.slice(2).includes(":") ||
      target
        .split("\\")
        .some(
          (s) =>
            /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s) ||
            /[. ]$/.test(s),
        ))
  )
    throw Error("Invalid Windows file path");
  return target;
}
export function controlledLink(link, source) {
  try {
    const destination = fs.readlinkSync(link);
    return (
      path.resolve(path.dirname(link), destination) === source &&
      fs.realpathSync(link) === fs.realpathSync(source)
    );
  } catch {
    return false;
  }
}
