import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  launcherName,
  launcherSuffix,
  previousNames,
  readBrand,
  root,
} from "./launchers.mjs";

const guides = [
  "README.md",
  "README.zh-TW.md",
  "macos/README.md",
  "macos/README.zh-TW.md",
  "windows/README.md",
  "windows/README.zh-TW.md",
  "scripts/mock/USAGE.md",
  "docs/guide.md",
  "docs/guide.zh-TW.md",
  "docs/parallel-features.zh-TW.md",
];

export function syncBrand(directory = root, override) {
  const config = readBrand(directory);
  const name = launcherName(override ?? config.name);
  const readme = fs.readFileSync(path.join(directory, "README.md"), "utf8");
  const prior = readme.match(/^# (.+)$/m)?.[1];
  if (!prior) throw Error("Missing project name in README.md");
  launcherName(prior);

  // Validate all four launchers and guides before moving any files. The
  // launchers themselves contain the implementation, including local changes.
  const files = [];
  for (const mock of [false, true]) {
    for (const ext of ["command", "cmd"]) {
      const folder = mock ? path.join(directory, "scripts/mock") : directory;
      const suffix = launcherSuffix(ext, mock);
      const source = path.join(folder, prior + suffix);
      const file = path.join(folder, name + suffix);
      const stat = fs.lstatSync(source);
      const signature =
        ext === "command"
          ? "source ./backend/runtime.zsh"
          : "windows\\launcher\\main.mjs";
      if (
        !stat.isFile() ||
        !fs.readFileSync(source, "utf8").includes(signature)
      )
        throw Error("Unrecognized launcher: " + source);
      const target = fs.lstatSync(file, { throwIfNoEntry: false });
      if (
        target &&
        source !== file &&
        !(
          prior.toLowerCase() === name.toLowerCase() &&
          stat.dev === target.dev &&
          stat.ino === target.ino &&
          !fs.readdirSync(folder).includes(name + suffix)
        )
      )
        throw Error("Refusing to replace an existing file: " + file);
      files.push({
        source,
        file,
        executable: ext === "command",
        mode: stat.mode,
      });
    }
  }

  const old = prior.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Do not rename repo links, legacy storage paths or video filenames.
  const pattern = new RegExp(
    `(?<![\\w-])(?:${old})(?=(?:-Mock)?(?:-macOS|-Windows)?\\.(?:command|cmd|lnk)\\b)|` +
      `(?<![\\w/\\\\.-])(?:${old})(?![\\w/\\\\-])`,
    "gu",
  );
  const edits = [];
  for (const guide of guides) {
    const file = path.join(directory, guide);
    if (!fs.lstatSync(file).isFile())
      throw Error("Not a regular file: " + file);
    const original = fs.readFileSync(file, "utf8");
    const content = original.replace(pattern, () => name);
    if (original !== content) edits.push({ file, original, content });
  }
  if (prior !== name) {
    config.name = name;
    config.previousNames = previousNames(config, name);
    if (
      !config.previousNames.includes(prior) &&
      prior.toLowerCase() !== name.toLowerCase()
    )
      config.previousNames.push(prior);
    const file = path.join(directory, "shared/brand.json");
    edits.push({
      file,
      original: fs.readFileSync(file, "utf8"),
      content: JSON.stringify(config, null, 2) + "\n",
    });
  }
  const moved = [];
  const written = [];
  try {
    for (const { source, file, executable, mode } of files) {
      if (source !== file) {
        fs.renameSync(source, file);
        moved.push({ source, file });
      }
      if (executable && process.platform !== "win32" && !(mode & 0o100))
        fs.chmodSync(file, mode | 0o111);
    }
    for (const edit of edits) {
      fs.writeFileSync(edit.file, edit.content);
      written.push(edit);
    }
  } catch (error) {
    for (const { source, file } of moved.reverse()) fs.renameSync(file, source);
    for (const { file, original } of written.reverse())
      fs.writeFileSync(file, original);
    throw error;
  }
  return name;
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  console.log("Launchers and guides synced for " + syncBrand());
