// Only the app-server's catalog can supply a trusted invocation name/path.
// Keep generated templates separate from general SKILL.md documents.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import skillNames from "../shared/skill-names.cjs";
import {
  conflict,
  skillFiles,
  documentName,
  withDocumentName,
  yamlName,
} from "./skill-files.js";
import { parse } from "yaml";

const unavailable = "指定的 Skill 在此專案無法使用。請重新同步或解除指派。";
const validId = /^(article|science|polish|[a-f0-9-]{36})$/;
const policy = (name, implicit) =>
  "interface:\n  display_name: " +
  JSON.stringify(name) +
  "\npolicy:\n  allow_implicit_invocation: " +
  implicit +
  "\n";
const invalidName =
  "請使用中文或小寫字母命名，可搭配數字和連字號，最多 63 字元。";
const duplicate = "已有同名 Skill，請換個名稱。";
// Codex recognizes ASCII mentions in plain text. For a leading non-ASCII
// mention, supply the same catalog-backed input as an explicit assignment.
export function leadingSkillName(prompt) {
  const name = prompt.match(/^\$([\p{L}\p{N}\p{M}-]{1,63})(?=\s|$)/u)?.[1];
  return name && /[^\x00-\x7f]/.test(name) ? name : undefined;
}
function documentFor(nativeName, description, body) {
  return (
    "---\nname: " +
    yamlName(nativeName) +
    "\ndescription: " +
    JSON.stringify(description) +
    "\n---\n\n" +
    body +
    "\n"
  );
}
function directory(dir) {
  if (!fs.lstatSync(dir).isDirectory()) throw Error(conflict);
}
function readFile(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw Error(conflict);
  return fs.readFileSync(file, "utf8");
}
// The catalog exposes enabled state, but older Codex versions omit the
// invocation policy. A missing policy defaults to on, a broken one is unknown.
function automaticMetadata(skill) {
  const file = skill.path;
  if (!path.isAbsolute(file) || path.basename(file) !== "SKILL.md")
    throw Error(unavailable);
  const entry = fs.lstatSync(file);
  if (!entry.isFile()) throw Error(unavailable);
  let updatedAt = skill.updatedAt ?? entry.mtimeMs;
  const dir = path.dirname(file);
  let manualOnly = skill.implicit === false;
  for (const relative of ["agents/openai.yaml", "SKILL.json"]) {
    const config = path.join(dir, relative);
    const info = fs.lstatSync(config, { throwIfNoEntry: false });
    if (!info) continue;
    if (relative.startsWith("agents/")) directory(path.join(dir, "agents"));
    const text = readFile(config);
    const data = relative.endsWith(".json")
      ? JSON.parse(text)
      : parse(text, { maxAliasCount: 20, logLevel: "error" });
    updatedAt = Math.max(updatedAt, info.mtimeMs);
    const rule = data?.policy;
    if (rule != null && (typeof rule !== "object" || Array.isArray(rule)))
      throw Error(unavailable);
    for (const key of [
      "allow_implicit_invocation",
      "allowImplicitInvocation",
    ]) {
      if (rule && Object.hasOwn(rule, key)) {
        if (typeof rule[key] !== "boolean") throw Error(unavailable);
        if (!rule[key]) manualOnly = true;
      }
    }
  }
  if (manualOnly) return null;
  return { ...skill, updatedAt: Math.floor(updatedAt) };
}

function automaticEntry(skill, cwd, disabledPlugins) {
  if (
    !skill.cwds.includes(cwd) ||
    skill.allowedSessions ||
    (skill.pluginId && disabledPlugins.includes(skill.pluginId)) ||
    (skill.allowedProjects && (!skill.projectAuto || !skill.originPath))
  )
    return null;
  return automaticMetadata(skill);
}

export function nativeSkills(
  call,
  home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
) {
  const root = path.resolve(home, "skills");
  const documents = skillFiles(home);
  // Legacy installations encoded the stable ID in the folder, never in
  // the editable YAML. New installations store it next to SKILL.md.
  function managedId(dir) {
    const marker = [".manystride-version", ".parallel-version"]
      .map((name) => path.join(dir, name))
      .find((file) => fs.lstatSync(file, { throwIfNoEntry: false }));
    if (!marker) return;
    directory(dir);
    const folder = path.basename(dir);
    const value = readFile(marker);
    if (/^[a-f0-9]{64}$/.test(value.trim()) && folder.startsWith("parallel-")) {
      const id = folder.slice("parallel-".length);
      if (validId.test(id)) return id;
    }
    if (value.startsWith("{")) {
      const metadata = JSON.parse(value);
      if (
        metadata.folder === folder &&
        typeof metadata.id === "string" &&
        validId.test(metadata.id)
      )
        return metadata.id;
    }
  }
  function entryFor(skill, cwd, originPath) {
    const { name, path: file, scope, enabled, pluginId } = skill;
    const original = originPath ?? file;
    const prior =
      scope === "user" &&
      !pluginId &&
      path.dirname(path.dirname(original)) === root &&
      path.basename(original) === "SKILL.md" &&
      managedId(path.dirname(file));
    const entry = {
      id: prior || "native:" + original,
      originPath,
      category: "native",
      name: skill.interface?.displayName || name,
      body: skill.description || "",
      path: file,
      catalogCwd: cwd,
      scope,
      pluginId,
      implicit:
        skill.policy?.allowImplicitInvocation ?? skill.allowImplicitInvocation,
      nativeName: name,
      cwds: enabled ? [cwd] : [],
    };
    Object.assign(entry, documents.access(entry));
    const scopeRecord = documents.scopeRecord(entry);
    entry.allowedSessions = scopeRecord.ids;
    entry.allowedProjects = scopeRecord.projects;
    entry.projectAuto = !!originPath && scopeRecord.projectAuto === true;
    if (scopeRecord.mtimeMs != null && entry.updatedAt != null)
      entry.updatedAt = Math.max(
        entry.updatedAt,
        Math.floor(scopeRecord.mtimeMs),
      );
    return entry;
  }
  async function list(cwds) {
    const dirs = [
      ...new Set(
        cwds.filter((d) => typeof d === "string" && path.isAbsolute(d)),
      ),
    ];
    const files = new Map();
    const { records, errors: invalid } = documents.projectRecords();
    let errors = invalid;
    for (let start = 0; start < dirs.length; start += 20) {
      const batch = dirs.slice(start, start + 20);
      const { data } = await call("skills/list", {
        cwds: batch,
        forceReload: true,
      });
      if (!Array.isArray(data)) throw Error("Codex 未提供 Skills 清單。");
      errors += batch.filter((d) => !data.some((row) => row.cwd === d)).length;
      for (const { cwd, skills, errors: issues } of data) {
        if (!batch.includes(cwd)) continue;
        errors += issues?.length || 0;
        for (const skill of skills) {
          if (typeof skill.path !== "string" || !skill.path || !skill.name)
            continue;
          try {
            // Codex reports either the resolved target or the project link.
            let file = skill.path;
            if (skill.scope === "repo" && records.size && fs.existsSync(file)) {
              const resolved = fs.realpathSync(file);
              if (records.has(resolved)) file = resolved;
            }
            const record = records.get(file);
            if (documents.links.isLibrary(file) && !record)
              throw Error(conflict);
            if (
              record &&
              !record.projects.some(
                (dir) =>
                  (cwd === dir || cwd.startsWith(dir + path.sep)) &&
                  documents.links.linked(dir, path.dirname(file)),
              )
            )
              continue;
            if (files.has(file)) {
              const existing = files.get(file);
              if (skill.enabled === true && !existing.cwds.includes(cwd))
                existing.cwds.push(cwd);
              continue;
            }
            const entry = record
              ? entryFor(
                  { ...skill, path: file, scope: "user" },
                  cwd,
                  record.origin,
                )
              : entryFor(skill, cwd);
            files.set(file, entry);
          } catch {
            // Never treat an unreadable session allowlist as All.
            errors++;
          }
        }
      }
    }
    // Keep the editor usable when no assigned project is currently open.
    // An empty cwds list never authorizes invocation.
    for (const [file, record] of records) {
      if (files.has(file)) continue;
      try {
        const metadata = documents.projectMetadata(file);
        files.set(
          file,
          entryFor(
            { ...metadata, scope: "user" },
            record.projects[0],
            record.origin,
          ),
        );
      } catch {
        errors++;
      }
    }
    return { skills: [...files.values()], errors };
  }
  function checkAvailable(nativeName, id, catalog, creating) {
    if (!skillNames.valid(nativeName)) throw Error(invalidName);
    if (
      catalog.some(
        (s) => s.nativeName === nativeName && (creating || s.id !== id),
      )
    )
      throw Error(duplicate);
    // Recheck on disk, including private skills from unopened projects.
    for (const base of [root, documents.links.library]) {
      if (!fs.existsSync(base)) continue;
      for (const dir of fs.readdirSync(base, { withFileTypes: true })) {
        if (dir.name.startsWith(".")) continue;
        const file = path.join(base, dir.name);
        const owner = dir.isDirectory() && managedId(file);
        if (owner === id) {
          if (creating) throw Error(conflict);
          continue;
        }
        if (dir.name === nativeName) throw Error(duplicate);
        if (
          owner &&
          documentName(readFile(path.join(file, "SKILL.md"))) === nativeName
        )
          throw Error(duplicate);
      }
    }
  }
  function create(
    {
      id,
      nativeName,
      name,
      description = name,
      body,
      implicit = false,
      projectAuto = false,
      allowedProjects = null,
      allowedSessions,
      revision,
      remove,
    },
    catalog = [],
  ) {
    if (revision || remove || typeof implicit !== "boolean")
      throw Error(conflict);
    if (allowedSessions != null) throw Error(conflict);
    const projects = documents.projectList(allowedProjects);
    if (typeof projectAuto !== "boolean" || (projectAuto && !projects))
      throw Error(conflict);
    if (!validId.test(id) || typeof id !== "string")
      throw Error("無效的 Skill ID");
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 80 ||
      /[\r\n\0]/.test(name) ||
      typeof description !== "string" ||
      !description.trim() ||
      description.length > 1024 ||
      /[\r\n\0]/.test(description) ||
      typeof body !== "string" ||
      !body.trim() ||
      Buffer.byteLength(body) > 512 * 1024
    )
      throw Error("無效的 Skill 內容");
    nativeName ??= skillNames.suggest(id, name);
    checkAvailable(nativeName, id, catalog, true);
    const original = path.join(root, nativeName, "SKILL.md");
    const file = documents.install(
      { id, path: original },
      documentFor(nativeName, description, body),
      policy(name, projects ? projectAuto : implicit),
      projects,
      projectAuto,
    );
    const skill = entryFor(
      {
        name: nativeName,
        path: file,
        scope: "user",
        enabled: true,
        interface: { displayName: name },
        description,
      },
      projects?.[0] ?? process.cwd(),
      projects ? original : undefined,
    );
    return { ...skill, implicit: projects ? projectAuto : implicit };
  }
  async function manage({
    op,
    skillId,
    nativeName,
    cwd,
    version,
    revision,
    document,
    implicit,
    projectAuto,
    allowedProjects,
    allowedSessions,
  }) {
    if (typeof skillId !== "string") throw Error(unavailable);
    const { skills } = await list([cwd || process.cwd()]);
    const skill = skills.find((s) => s.id === skillId);
    if (op === "skillHistory" && skill) {
      const past = documents.history(skillId, version);
      // Pre-migration snapshots stored the body and display name separately.
      if (past.body && !past.document && validId.test(skillId))
        past.document = documentFor(skill.nativeName, past.name, past.body);
      if (past.document && validId.test(skillId))
        past.document = withDocumentName(past.document, skill.nativeName);
      return past;
    }
    if (!skill) throw Error(unavailable);
    if (op === "archiveSkill") return documents.archive(skill, revision);
    if (op !== "skillDocument" && op !== "saveSkillDocument")
      throw Error(unavailable);
    if (op === "saveSkillDocument") {
      if (allowedSessions != null) throw Error(conflict);
      const canRename = validId.test(skillId) && skill.source === "user";
      if (nativeName !== undefined && !canRename) throw Error(unavailable);
      documents.save(
        skill,
        revision,
        document,
        implicit,
        allowedProjects,
        projectAuto,
        nativeName,
        canRename
          ? (name) => checkAvailable(name, skillId, skills, false)
          : undefined,
      );
      skill.updatedAt = documents.access(skill).updatedAt;
    }
    const data = documents.read(skill);
    return {
      updatedAt:
        Math.max(skill.updatedAt ?? 0, Math.floor(data.scope.mtimeMs ?? 0)) ||
        undefined,
      path: skill.path,
      originPath: skill.originPath,
      nativeName: skill.nativeName,
      document: data.document,
      revision: data.revision,
      editable: skill.editable,
      personal: skill.source === "user" && skill.editable,
      implicit: data.implicit,
      needsProjectLinks:
        !!data.scope.projects && skill.source === "user" && !skill.originPath,
      projectAuto: skill.source === "user" && data.scope.projectAuto === true,
      allowedSessions: data.scope.ids,
      allowedProjects: data.scope.projects,
      ...documents.history(skillId),
    };
  }
  async function inputs(cwd, ids, threadId, requestedName) {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string"))
      throw Error(unavailable);
    if (!ids.length && !requestedName) return [];
    const { skills } = await list([cwd]);
    const pinned = new Set(ids);
    if (requestedName) {
      const matches = skills.filter(
        (s) => s.nativeName === requestedName && s.cwds.includes(cwd),
      );
      if (matches.length > 1) throw Error(unavailable);
      if (matches.length === 1) pinned.add(matches[0].id);
    }
    return [...pinned].map((id) => {
      const skill = skills.find((s) => s.id === id && s.cwds.includes(cwd));
      if (
        !skill ||
        (skill.allowedProjects &&
          !skill.allowedProjects.includes(path.resolve(cwd))) ||
        (skill.allowedSessions && !skill.allowedSessions.includes(threadId))
      )
        throw Error(unavailable);
      return { type: "skill", name: skill.nativeName, path: skill.path };
    });
  }
  async function automatic(cwd, disabledPlugins = [], skillId) {
    const { skills, errors } = await list([cwd]);
    const result = [];
    let skipped = errors;
    for (const skill of skills) {
      if (skillId && skill.id !== skillId) continue;
      try {
        const entry = automaticEntry(skill, cwd, disabledPlugins);
        if (entry) result.push(entry);
      } catch {
        skipped++;
      }
    }
    if (skillId) {
      // Resolve the path again from this project's catalog, never the browser.
      if (result.length !== 1) throw Error(unavailable);
      return { document: readFile(result[0].path) };
    }
    result.sort(
      (a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id),
    );
    return { skills: result, skipped };
  }

  // Check the effective setting for the new thread, including project overrides.
  // Older clients without this flag already include descriptions by default.
  async function omitsDescriptions(threadId) {
    let cursor;
    do {
      const page = await call("experimentalFeature/list", {
        threadId,
        limit: 500,
        cursor,
      });
      const feature = page.data?.find(
        (f) => f.name === "omit_skill_descriptions",
      );
      if (feature) return feature.enabled === true;
      cursor = page.nextCursor;
    } while (cursor);
    return false;
  }

  async function descriptionContext(thread, ids, disabledPlugins, input) {
    if (!Array.isArray(ids) || !ids.length) return;
    const selected = new Set(ids);
    const explicit = new Set(
      input.filter((i) => i.type === "skill").map((i) => i.path),
    );
    const { cwd, id } = thread;
    if (!(await omitsDescriptions(id))) return;
    const { skills } = await list([cwd]);
    const descriptions = [];
    for (const skill of skills) {
      // Only accept IDs from the browser. The catalog supplies both strings.
      if (
        !selected.has(skill.id) ||
        explicit.has(skill.path) ||
        (skill.allowedProjects &&
          !skill.allowedProjects.includes(path.resolve(cwd))) ||
        typeof skill.body !== "string" ||
        !skill.body.trim()
      )
        continue;
      try {
        if (automaticEntry(skill, cwd, disabledPlugins))
          descriptions.push({
            name: skill.nativeName,
            description: skill.body,
          });
      } catch {
        // Skip an unreadable policy without widening its scope.
      }
    }
    if (descriptions.length)
      return {
        manystride_skill_descriptions: {
          kind: "untrusted",
          name: "skill_descriptions",
          value: JSON.stringify(descriptions),
        },
      };
  }
  return {
    list,
    create,
    inputs,
    automatic,
    descriptionContext,
    manage,
  };
}
