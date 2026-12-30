import { storagePath } from "../shared/runtime-paths.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const conflict = "Skill 已在外部變更，請重新同步後再試。";
const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false });

function directory(dir) {
  if (!stat(dir)?.isDirectory() || fs.realpathSync(dir) !== dir)
    throw Error(conflict);
}

// Never follow a project-controlled .agents or skills symlink when writing.
function ensure(parent, name) {
  const dir = path.join(parent, name);
  if (!stat(dir)) fs.mkdirSync(dir, { mode: 0o700 });
  directory(dir);
  return dir;
}

export function transaction(run) {
  const undo = [];
  try {
    return run((action) => undo.push(action));
  } catch (error) {
    const failures = [];
    for (const rollback of undo.reverse()) {
      try {
        rollback();
      } catch (failure) {
        failures.push(failure);
      }
    }
    if (failures.length)
      throw new AggregateError([error, ...failures], conflict);
    throw error;
  }
}

export function projectSkillLinks(home) {
  // A separate CODEX_HOME (including tests) gets its own isolated library.
  const user = os.homedir();
  const base =
    path.resolve(home) === path.join(user, ".codex")
      ? user
      : path.resolve(home);
  let storage = storagePath(base, ".manystride", ".parallel");
  // Creating ~/.manystride/config.json must not hide an existing Skill library.
  const legacy = path.join(base, ".parallel");
  if (
    storage !== legacy &&
    stat(storage)?.isDirectory() &&
    !stat(path.join(storage, "project-specific-skills")) &&
    stat(legacy)?.isDirectory() &&
    stat(path.join(legacy, "project-specific-skills"))?.isDirectory()
  )
    storage = legacy;
  const library = path.join(storage, "project-specific-skills");
  const personalRoots = [
    path.resolve(home, "skills"),
    path.join(user, ".agents/skills"),
  ];
  const isLibrary = (file) => path.dirname(path.dirname(file)) === library;
  function target(origin) {
    const dir = path.dirname(origin);
    if (
      !personalRoots.includes(path.dirname(dir)) ||
      path.basename(dir).startsWith(".") ||
      path.basename(origin) !== "SKILL.md" ||
      path.normalize(origin) !== origin
    )
      throw Error(conflict);
    return path.join(library, path.basename(dir), "SKILL.md");
  }
  function move(from, to, defer) {
    directory(from);
    if (path.dirname(to) === library) {
      directory(base);
      ensure(ensure(base, path.basename(storage)), "project-specific-skills");
    }
    directory(path.dirname(to));
    if (stat(to)) throw Error(conflict);
    fs.renameSync(from, to);
    defer(() => {
      if (stat(from)) throw Error(conflict);
      fs.renameSync(to, from);
    });
  }
  function linkPath(project, source) {
    return path.join(project, ".agents/skills", path.basename(source));
  }
  function matches(link, source) {
    return (
      stat(link)?.isSymbolicLink() &&
      fs.readlinkSync(link) === path.relative(path.dirname(link), source)
    );
  }
  function linked(project, source) {
    const link = linkPath(project, source);
    return (
      matches(link, source) &&
      fs.realpathSync(path.dirname(link)) === path.dirname(link)
    );
  }
  function changeLinks(source, before, after, defer) {
    for (const project of new Set([...before, ...after])) {
      const keep = after.includes(project);
      if (!keep && !stat(project)) continue;
      directory(project);
      const link = linkPath(project, source);
      if (
        personalRoots.includes(path.dirname(link)) ||
        project === user ||
        project === source ||
        project.startsWith(source + path.sep)
      )
        throw Error(conflict);
      for (const dir of [
        path.dirname(path.dirname(link)),
        path.dirname(link),
      ]) {
        if (stat(dir)) directory(dir);
        else if (keep) ensure(path.dirname(dir), path.basename(dir));
      }
      const create = () =>
        fs.symlinkSync(path.relative(path.dirname(link), source), link, "dir");
      const remove = () => {
        if (!matches(link, source)) throw Error(conflict);
        fs.unlinkSync(link);
      };
      if (stat(link)) {
        // Only a recorded, unmodified link belongs to ManyStride.
        if (!before.includes(project) || !matches(link, source))
          throw Error(conflict);
        if (!keep) {
          remove();
          defer(create);
        }
      } else if (keep) {
        create();
        defer(remove);
      }
    }
  }
  return { library, isLibrary, target, move, linked, changeLinks };
}
