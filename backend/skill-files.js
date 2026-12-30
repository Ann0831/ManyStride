import { storagePath } from "../shared/runtime-paths.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { parseDocument } from "yaml";
import { projectSkillLinks, transaction } from "./project-skill-links.js";

export const conflict = "Skill 已在外部變更，請重新同步後再試。";
export const hash = (text) => createHash("sha256").update(text).digest("hex");
const invalid = "請填寫 SKILL.md 的 name、description 和指示。";
const protectedFile = "此 Skill 無法直接修改。";
const limit = 1024 * 1024;
const create = (file, body, mode = 0o600) =>
  fs.writeFileSync(file, body, { flag: "wx", mode });

function regular(file, max = limit) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > max)
    throw Error(conflict);
  return stat;
}
function safeDir(dir) {
  if (fs.realpathSync(dir) !== dir || !fs.lstatSync(dir).isDirectory())
    throw Error(conflict);
}
function documentHeader(text) {
  if (
    typeof text !== "string" ||
    Buffer.byteLength(text) > limit ||
    text.includes("\0")
  )
    throw Error(invalid);
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n([\s\S]*)$/);
  if (!match || !match[2].trim()) throw Error(invalid);
  const header = parseDocument(match[1]);
  const name = header.get("name");
  const description = header.get("description");
  if (
    header.errors.length ||
    typeof name !== "string" ||
    !name.trim() ||
    typeof description !== "string" ||
    !description.trim()
  )
    throw Error(invalid);
  return header;
}
export function documentName(text) {
  return documentHeader(text).get("name");
}
export function withDocumentName(text, replacement) {
  const header = documentHeader(text);
  if (replacement === header.get("name")) return text;
  const [start, end] = header.get("name", true).range;
  const offset = text.indexOf("\n") + 1;
  const updated =
    text.slice(0, offset + start) +
    yamlName(replacement) +
    text.slice(offset + end);
  if (documentName(updated) !== replacement) throw Error(invalid);
  return updated;
}
export const yamlName = (name) =>
  /^(?:true|false|null|yes|no|on|off|[0-9].*)$/i.test(name)
    ? JSON.stringify(name)
    : name;

// Read both supported policy files without following links. Keep unrelated
// metadata and comments when changing the invocation flag.
const implicitKeys = ["allow_implicit_invocation", "allowImplicitInvocation"];
function policyFiles(dir) {
  const agents = path.join(dir, "agents");
  if (fs.lstatSync(agents, { throwIfNoEntry: false })) safeDir(agents);
  return [path.join(agents, "openai.yaml"), path.join(dir, "SKILL.json")].map(
    (file) => {
      if (!fs.lstatSync(file, { throwIfNoEntry: false })) return { file };
      const mode = regular(file).mode & 0o777;
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        fs.readFileSync(file),
      );
      return { file, text, mode };
    },
  );
}
function policyState(files, fallback) {
  const [yamlFile, jsonFile] = files;
  const yaml = parseDocument(yamlFile.text ?? "{}");
  if (yaml.errors.length) throw Error(conflict);
  const config = yaml.toJS({ maxAliasCount: 20 });
  const manifest = JSON.parse(jsonFile.text ?? "{}");
  const values = [];
  for (const data of [config, manifest]) {
    if (data != null && (typeof data !== "object" || Array.isArray(data)))
      throw Error(conflict);
    const rule = data?.policy;
    if (rule == null) continue;
    if (typeof rule !== "object" || Array.isArray(rule)) throw Error(conflict);
    for (const key of implicitKeys) {
      if (!Object.hasOwn(rule, key)) continue;
      if (typeof rule[key] !== "boolean") throw Error(conflict);
      values.push(rule[key]);
    }
  }
  return {
    implicit: values.length ? values.every(Boolean) : fallback !== false,
    changes(value) {
      if (typeof value !== "boolean") throw Error(conflict);
      yaml.setIn(["policy", implicitKeys[0]], value);
      if (yaml.hasIn(["policy", implicitKeys[1]]))
        yaml.setIn(["policy", implicitKeys[1]], value);
      const changes = [{ ...yamlFile, next: yaml.toString() }];
      let changed = false;
      for (const key of implicitKeys) {
        if (manifest?.policy && Object.hasOwn(manifest.policy, key)) {
          manifest.policy[key] = value;
          changed = true;
        }
      }
      if (changed)
        changes.push({
          ...jsonFile,
          next: JSON.stringify(manifest, null, 2) + "\n",
        });
      return changes;
    },
  };
}

// Backups live outside discovery roots. Clients only receive opaque version IDs.
export function skillFiles(home) {
  const root = path.resolve(home, "skills");
  const links = projectSkillLinks(home);
  const backups = storagePath(
    path.resolve(home),
    "manystride-history",
    "parallel-history",
  );
  // Project paths and legacy session IDs are private. Never include them in
  // SKILL.md or a project working tree.
  const scopes = storagePath(
    path.resolve(home),
    "manystride-scopes",
    "parallel-scopes",
  );
  function projectList(dirs) {
    if (dirs === null) return null;
    if (!Array.isArray(dirs) || !dirs.length)
      throw Error("請至少選擇一個專案。");
    const paths = dirs.map((dir) => {
      if (
        typeof dir !== "string" ||
        !path.isAbsolute(dir) ||
        dir.includes("\0") ||
        dir.split("/").some((part) => part === ".." || part === ".")
      )
        throw Error("請輸入資料夾");
      return path.resolve(dir);
    });
    return [...new Set(paths)].sort();
  }
  const projectScope = (dirs, projectAuto, origin) =>
    JSON.stringify(
      dirs
        ? { projects: dirs, ...(projectAuto && { projectAuto: true }), origin }
        : null,
    );
  // Index only private records written by ManyStride. A project symlink alone
  // must never grant edit access to a directory outside the personal roots.
  function projectRecords() {
    const records = new Map();
    let errors = 0;
    if (fs.lstatSync(scopes, { throwIfNoEntry: false })) {
      safeDir(scopes);
      for (const name of fs.readdirSync(scopes)) {
        if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
        try {
          const file = path.join(scopes, name);
          regular(file);
          const record = JSON.parse(fs.readFileSync(file, "utf8"));
          if (!record?.origin) continue;
          const origin = record.origin;
          if (hash(origin) + ".json" !== name) throw Error(conflict);
          const target = links.target(origin);
          if (records.has(target)) throw Error(conflict);
          safeDir(path.dirname(target));
          regular(target);
          records.set(target, {
            origin,
            projects: projectList(record.projects),
          });
        } catch {
          errors++;
        }
      }
    }
    return { records, errors };
  }
  function projectMetadata(file) {
    safeDir(path.dirname(file));
    regular(file);
    const text = fs.readFileSync(file, "utf8");
    const name = documentName(text);
    const header = parseDocument(text.split(/\r?\n---[ \t]*\r?\n/)[0]);
    const yaml = policyFiles(path.dirname(file))[0].text;
    const displayName =
      yaml && parseDocument(yaml).getIn(["interface", "display_name"]);
    return {
      name,
      description: header.get("description"),
      interface: {
        displayName: typeof displayName === "string" ? displayName : name,
      },
      path: file,
      enabled: false,
    };
  }
  function sessionList(ids) {
    if (ids === null) return null;
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.some(
        (id) =>
          typeof id !== "string" ||
          !id.trim() ||
          id.startsWith("draft:") ||
          id.length > 256,
      )
    )
      throw Error("請至少選擇一個對話。");
    return [...new Set(ids)].sort();
  }
  function scopeRecord(skill) {
    const file = path.join(
      scopes,
      hash(skill.originPath ?? skill.path) + ".json",
    );
    if (fs.lstatSync(scopes, { throwIfNoEntry: false })) safeDir(scopes);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) {
      if (skill.originPath) throw Error(conflict);
      return { file, ids: null, projects: null };
    }
    const stat = regular(file);
    const text = fs.readFileSync(file, "utf8");
    // Old records were arrays of thread IDs. Keep enforcing those until
    // the user explicitly saves a project selection or chooses All.
    const value = JSON.parse(text);
    if (
      value?.origin !== skill.originPath ||
      (skill.originPath && links.target(skill.originPath) !== skill.path)
    )
      throw Error(conflict);
    const legacy = Array.isArray(value);
    if (value !== null && !legacy && !Array.isArray(value?.projects))
      throw Error(conflict);
    return {
      file,
      text,
      ids: legacy ? sessionList(value) : null,
      projects: legacy || value === null ? null : projectList(value.projects),
      projectAuto: value?.projectAuto === true,
      mtimeMs: stat.mtimeMs,
    };
  }
  // Make the catalog entry visible only after its policy and scope are ready.
  function install(skill, document, yaml, projects, projectAuto) {
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    safeDir(root);
    const target = path.dirname(skill.path);
    if (
      path.dirname(target) !== root ||
      fs.lstatSync(target, { throwIfNoEntry: false })
    )
      throw Error(conflict);
    const scope = scopeRecord(skill);
    if (scope.ids || scope.projects) throw Error(conflict);
    const stage = fs.mkdtempSync(path.resolve(home, ".skill-create-"));
    const destination = projects ? links.target(skill.path) : skill.path;
    try {
      fs.mkdirSync(path.join(stage, "agents"), { mode: 0o700 });
      create(path.join(stage, "agents/openai.yaml"), yaml);
      create(path.join(stage, "SKILL.md"), document);
      create(
        path.join(stage, ".manystride-version"),
        JSON.stringify({ id: skill.id, folder: path.basename(target) }),
      );
      transaction((defer) => {
        if (projects) {
          fs.mkdirSync(scopes, { recursive: true, mode: 0o700 });
          safeDir(scopes);
          const value = projectScope(projects, projectAuto, skill.path);
          if (Buffer.byteLength(value) > limit) throw Error(invalid);
          const tmp = scope.file + "." + randomUUID();
          create(tmp, value);
          try {
            fs.renameSync(tmp, scope.file);
            defer(() => {
              if (scope.text === undefined) fs.unlinkSync(scope.file);
              else fs.writeFileSync(scope.file, scope.text);
            });
          } finally {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          }
        }
        links.move(stage, path.dirname(destination), defer);
        if (projects)
          links.changeLinks(path.dirname(destination), [], projects, defer);
      });
      return destination;
    } finally {
      if (fs.existsSync(stage))
        fs.rmSync(stage, { recursive: true, force: true });
    }
  }
  function versions(id, write = false) {
    const dir = path.join(backups, hash(id));
    for (const folder of [backups, dir]) {
      if (write) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      if (!fs.existsSync(folder)) return;
      safeDir(folder);
    }
    return dir;
  }
  function backup(id, data) {
    const dir = versions(id, true);
    const version = Date.now() + "-" + randomUUID();
    create(path.join(dir, version + ".json"), JSON.stringify(data));
  }
  function history(id, version) {
    const dir = versions(id);
    const files = dir
      ? fs
          .readdirSync(dir)
          .filter((f) => /^\d{13}-[a-f0-9-]{36}\.json$/.test(f))
          .sort()
          .reverse()
      : [];
    if (version == null)
      return {
        versions: files.map((f) => ({
          id: f.slice(0, -5),
          time: Number(f.slice(0, 13)),
        })),
      };
    if (typeof version !== "string" || !files.includes(version + ".json"))
      throw Error(conflict);
    const file = path.join(dir, version + ".json");
    regular(file, 8 * limit);
    return JSON.parse(fs.readFileSync(file, "utf8"));
  }
  // A scope on its own is insufficient. Some plug-ins are reported as user skills.
  function access(skill) {
    const file = skill.path;
    const dir = path.dirname(file);
    const parent = path.dirname(dir);
    const plugin =
      skill.scope === "plugin" ||
      !!skill.pluginId ||
      file.startsWith(path.resolve(home, "plugins") + path.sep);
    const source = plugin
      ? "plugin"
      : skill.scope === "system" ||
          file.startsWith(path.join(root, ".system") + path.sep)
        ? "system"
        : skill.scope === "repo"
          ? "repo"
          : skill.scope === "user"
            ? "user"
            : "other";
    const base = { source, editable: false };
    if (
      !path.isAbsolute(file) ||
      path.normalize(file) !== file ||
      path.basename(file) !== "SKILL.md"
    )
      return base;
    let stat;
    try {
      safeDir(dir);
      stat = regular(file);
      base.updatedAt = Math.floor(stat.mtimeMs);
    } catch {
      return base;
    }
    // A policy edit can change invocation without touching SKILL.md.
    for (const config of ["agents/openai.yaml", "SKILL.json"]) {
      try {
        const target = path.join(dir, config);
        if (
          config.startsWith("agents/") &&
          !fs
            .lstatSync(path.dirname(target), { throwIfNoEntry: false })
            ?.isDirectory()
        )
          continue;
        const stat = fs.lstatSync(target, { throwIfNoEntry: false });
        if (stat?.isFile())
          base.updatedAt = Math.max(base.updatedAt, Math.floor(stat.mtimeMs));
      } catch {
        // Unavailable metadata must not hide the skill.
      }
    }
    const personal =
      (parent === links.library &&
        skill.originPath &&
        links.target(skill.originPath) === file) ||
      parent === root ||
      parent === path.join(os.homedir(), ".agents", "skills");
    const project =
      [".agents", ".codex"].includes(path.basename(path.dirname(parent))) &&
      path.basename(parent) === "skills" &&
      (skill.catalogCwd + path.sep).startsWith(
        path.dirname(path.dirname(parent)) + path.sep,
      );
    // Check the catalog path as well as the source. A plugin ID alone
    // must never grant write access to a file outside the plugin cache.
    const knownLocation =
      (source === "user" && personal) ||
      (source === "repo" && project) ||
      (source === "system" && parent === path.join(root, ".system")) ||
      (source === "plugin" &&
        dir.startsWith(path.resolve(home, "plugins", "cache") + path.sep));
    if (
      !knownLocation ||
      path.basename(dir).startsWith(".") ||
      !(stat.mode & 0o222)
    )
      return base;
    try {
      // Saving stages a replacement in the same directory. Respect read-only
      // originals even where replacing the file would otherwise be possible.
      fs.accessSync(file, fs.constants.R_OK | fs.constants.W_OK);
      fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK);
      base.editable = true;
    } catch {
      // Leave the document available for preview.
    }
    return base;
  }
  function read(skill) {
    const dir = path.dirname(skill.path);
    if (
      path.basename(skill.path) !== "SKILL.md" ||
      !path.isAbsolute(skill.path)
    )
      throw Error(conflict);
    safeDir(dir);
    const stat = regular(skill.path);
    const document = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(fs.readFileSync(skill.path));
    const policies = skill.editable ? policyFiles(dir) : [];
    const scope = scopeRecord(skill);
    const revision = hash(
      JSON.stringify([document, scope.text, ...policies.map((p) => p.text)]),
    );
    let implicit;
    if (skill.editable) {
      try {
        implicit = policyState(policies, skill.implicit).implicit;
      } catch {
        // A malformed policy must not be silently replaced by the editor.
        implicit = null;
      }
    }
    return {
      document,
      revision,
      mode: stat.mode & 0o777,
      implicit,
      policies,
      scope,
    };
  }
  function save(
    skill,
    revision,
    text,
    implicit,
    allowedProjects,
    projectAuto,
    nativeName,
    validateRename,
  ) {
    const rights = access(skill);
    if (!rights.editable) throw Error(protectedFile);
    const current = read(skill);
    if (current.revision !== revision) throw Error(conflict);
    const projects =
      allowedProjects === undefined
        ? current.scope.projects
        : projectList(allowedProjects);
    const personal = rights.source === "user";
    const origin = skill.originPath ?? skill.path;
    const destination = personal && projects ? links.target(origin) : origin;
    const oldProjects = skill.originPath ? current.scope.projects : [];
    if (projectAuto === undefined)
      projectAuto = !!projects && personal && !!current.scope.projectAuto;
    if (
      typeof projectAuto !== "boolean" ||
      (projectAuto && (!projects || !personal || current.implicit == null))
    )
      throw Error(protectedFile);
    if (projects) implicit = projectAuto;
    if (allowedProjects === undefined && current.scope.ids) implicit = false;
    const nextScope = projectScope(
      projects,
      projectAuto,
      personal && projects ? origin : undefined,
    );
    const changes = [];
    if (text !== current.document || nativeName !== undefined) {
      const previous = documentName(current.document);
      const edited = documentName(text);
      // Older editors send a separate name and leave the document unchanged.
      if (
        nativeName !== undefined &&
        edited !== previous &&
        edited !== nativeName
      )
        throw Error(conflict);
      const next = nativeName === undefined ? edited : nativeName;
      if (next !== previous) {
        if (!validateRename)
          throw Error("請保留 SKILL.md 的 name，並填寫 description 和指示。");
        validateRename(next);
        if (next !== edited) text = withDocumentName(text, next);
        skill.nativeName = next;
      }
    }
    if (text !== current.document) {
      changes.push({
        file: skill.path,
        text: current.document,
        next: text,
        mode: current.mode,
      });
    }
    if (implicit !== undefined && implicit !== current.implicit) {
      if (current.implicit == null) throw Error(protectedFile);
      changes.push(
        ...policyState(current.policies, skill.implicit).changes(implicit),
      );
    }
    if (
      (allowedProjects !== undefined && current.scope.ids) ||
      nextScope !==
        projectScope(
          current.scope.projects,
          current.scope.projectAuto,
          skill.originPath,
        )
    ) {
      changes.push({
        ...current.scope,
        next: nextScope,
      });
    }
    if (!changes.length && !skill.originPath) return;
    const previousDir = path.dirname(skill.path);
    const nextDir = path.dirname(destination);
    transaction((defer) => {
      if (read(skill).revision !== revision) throw Error(conflict);
      if (changes.length)
        backup(skill.id, {
          document: current.document,
          implicit: current.implicit,
        });
      // Move out of global discovery before enabling implicit invocation.
      if (personal && projects && !skill.originPath)
        links.move(previousDir, nextDir, defer);
      const activeDir = personal && projects ? nextDir : previousDir;
      for (const change of changes) {
        const file =
          change.file === current.scope.file
            ? change.file
            : path.join(activeDir, path.relative(previousDir, change.file));
        const dir = path.dirname(file);
        if (change.text === undefined)
          fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        safeDir(dir);
        if (Buffer.byteLength(change.next) > limit) throw Error(invalid);
        const replace = (text) => {
          const tmp = path.join(dir, ".manystride-" + randomUUID());
          create(tmp, text, change.mode);
          try {
            fs.renameSync(tmp, file);
          } finally {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          }
        };
        if (change.text === undefined) {
          if (fs.lstatSync(file, { throwIfNoEntry: false }))
            throw Error(conflict);
        } else {
          regular(file);
          if (fs.readFileSync(file, "utf8") !== change.text)
            throw Error(conflict);
        }
        replace(change.next);
        defer(() =>
          change.text === undefined
            ? fs.unlinkSync(file)
            : replace(change.text),
        );
      }
      if (personal && (projects || skill.originPath))
        links.changeLinks(activeDir, oldProjects, projects ?? [], defer);
      if (skill.originPath && !projects)
        links.move(previousDir, nextDir, defer);
    });
    skill.path = destination;
    skill.originPath = personal && projects ? origin : undefined;
  }
  function archive(skill, revision) {
    const rights = access(skill);
    if (!rights.editable || rights.source !== "user")
      throw Error(protectedFile);
    const current = read(skill);
    if (current.revision !== revision) throw Error(conflict);
    const dir = path.dirname(skill.path);
    const archiveRoot = storagePath(
      path.resolve(home),
      "manystride-archive",
      "parallel-archive",
    );
    fs.mkdirSync(archiveRoot, { recursive: true, mode: 0o700 });
    safeDir(archiveRoot);
    const dest = path.join(
      archiveRoot,
      path.basename(dir) + "-" + randomUUID(),
    );
    backup(skill.id, {
      document: current.document,
      implicit: current.implicit,
    });
    if (read(skill).revision !== revision) throw Error(conflict);
    transaction((defer) => {
      if (skill.originPath)
        links.changeLinks(dir, current.scope.projects, [], defer);
      links.move(dir, dest, defer);
      if (current.scope.text !== undefined) fs.unlinkSync(current.scope.file);
    });
    return { archived: true };
  }
  return {
    access,
    read,
    save,
    archive,
    install,
    history,
    scopeRecord,
    projectList,
    projectRecords,
    projectMetadata,
    links,
  };
}
