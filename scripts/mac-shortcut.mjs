import { runtimePath } from "../shared/runtime-paths.js";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  launcherName,
  launcherSuffix,
  previousNames,
  readBrand,
  root,
} from "./launchers.mjs";

function inspect(link) {
  const stat = fs.lstatSync(link, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isSymbolicLink()) return { target: null };
  return {
    target: fs.readlinkSync(link),
    identity: [stat.dev, stat.ino, stat.birthtimeMs].join(":"),
  };
}

// Before shortcut tracking, a standard link was an absolute path to a
// branded launcher. Recognize it only while that installation is verifiable.
function olderInstall(target, name) {
  if (!path.isAbsolute(target)) return false;
  const directory = path.dirname(target);
  const file = path.basename(target);
  if (file !== name + ".command" && file !== name + launcherSuffix("command"))
    return false;
  try {
    return (
      fs.lstatSync(target).isFile() &&
      fs.statSync(target).size < 65536 &&
      fs.lstatSync(path.join(directory, "scripts/mac-shortcut.mjs")).isFile() &&
      readBrand(directory).name === name &&
      fs.readFileSync(target, "utf8").includes("scripts/mac-shortcut.mjs")
    );
  } catch {
    return false;
  }
}

function readRecord(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

export function syncShortcut(
  desktop,
  directory = root,
  name = launcherName(),
  started = Date.now(),
) {
  const filename = launcherName(name) + ".command";
  const target = path.join(directory, name + launcherSuffix("command"));
  const link = path.join(desktop, filename);
  if (!fs.lstatSync(target, { throwIfNoEntry: false })?.isFile()) return false;
  fs.accessSync(target, fs.constants.X_OK);

  const current = inspect(link);
  if (current && !current.target) return false;
  const state = path.join(
    runtimePath(path.join(path.dirname(desktop), "Library/Application Support")),
    "shortcuts",
  );
  const record = path.join(state, name + ".json");
  const previous = readRecord(record);
  // A delayed background helper must not switch back to an earlier launch.
  if (previous?.started > started && previous.started <= Date.now())
    return false;
  if (current && current.target !== target) {
    const legacy = path.join(directory, filename);
    const sameProject =
      current.target === legacy &&
      !fs.lstatSync(legacy, { throwIfNoEntry: false });
    const owned = previous
      ? current.identity === previous.identity &&
        current.target === previous.target
      : olderInstall(current.target, name);
    if (!sameProject && !owned) return false;
  }

  fs.mkdirSync(state, { recursive: true, mode: 0o700 });
  if (!current) {
    fs.symlinkSync(target, link);
  } else if (current.target !== target) {
    // Create the replacement first so a failure leaves the old shortcut usable.
    const temp = path.join(desktop, "." + randomUUID() + ".command");
    fs.symlinkSync(target, temp);
    try {
      if (inspect(link)?.identity !== current.identity) return false;
      fs.renameSync(temp, link);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  const confirmed = inspect(link);
  if (confirmed?.target !== target) return false;
  const pending = path.join(state, randomUUID() + ".tmp");
  fs.writeFileSync(pending, JSON.stringify({ ...confirmed, started }), {
    flag: "wx",
    mode: 0o600,
  });
  try {
    fs.renameSync(pending, record);
  } finally {
    fs.rmSync(pending, { force: true });
  }

  for (const old of previousNames(readBrand(directory), name)) {
    const file = old + ".command";
    const prior = path.join(desktop, file);
    const original = inspect(prior)?.target;
    if (
      (original === path.join(directory, file) ||
        original === path.join(directory, old + launcherSuffix("command"))) &&
      !fs.lstatSync(original, { throwIfNoEntry: false })
    )
      fs.unlinkSync(prior);
  }
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.env.HOME) {
  const started = Number(process.argv[2]) * 1000 || performance.timeOrigin;
  if (
    !syncShortcut(
      path.join(process.env.HOME, "Desktop"),
      root,
      launcherName(),
      started,
    )
  )
    process.exitCode = 1;
}
