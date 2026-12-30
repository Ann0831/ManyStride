import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { directory, locked, replace } from "./private-files.js";
import { isDeepStrictEqual } from "node:util";

const limit = 16 * 1024 * 1024;
const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const label = (value) =>
  typeof value === "string" && !!value && !value.includes("\0");
const strings = (value) =>
  Array.isArray(value) &&
  value.every(label) &&
  new Set(value).size === value.length;
const languages = new Set([
  "auto",
  "en",
  "zh-Hant",
  "zh-Hans",
  "ja",
  "ko",
  "es",
  "fr",
  "de",
  "pt-BR",
]);

function valid(key, value) {
  switch (key) {
    case "language":
      return languages.has(value);
    case "fontScale":
      return (
        Number.isInteger(value) &&
        value >= 80 &&
        value <= 150 &&
        value % 5 === 0
      );
    case "sound":
    case "desktopNotifications":
      return typeof value === "boolean";
    case "projects":
      return strings(value);
    default:
      return /^seen:\d+\.\d+$/.test(key) && value === true;
  }
}

const ruleFields = new Set([
  "outcome",
  "verification",
  "constraints",
  "boundaries",
  "iteration",
  "stop",
]);
function validRules(value) {
  return (
    object(value) &&
    Object.entries(value).every(([field, text]) =>
      field === "attach"
        ? typeof text === "boolean"
        : ruleFields.has(field) && typeof text === "string",
    )
  );
}
function validSkill(s) {
  if (!object(s) || !label(s.id) || !label(s.name) || !strings(s.sessions))
    return false;
  return Object.entries(s).every(([field, value]) => {
    switch (field) {
      case "id":
      case "name":
      case "sessions":
        return true;
      case "category":
        return ["native", "text"].includes(value);
      case "allowedProjects":
      case "allowedSessions":
      case "assignedProjects":
        return value === null || strings(value);
      case "includeDescription":
      case "projectAuto":
      case "implicit":
        return typeof value === "boolean";
      case "updatedAt":
        return Number.isFinite(value);
      case "body":
      case "description":
      case "nativeName":
      case "revision":
        return value === null || typeof value === "string";
      default:
        return false;
    }
  });
}
const isDraft = (key) => key.startsWith("rules:draft:");
const realId = (id) => label(id) && !id.startsWith("draft:");
const threadKey = (key) =>
  (key.startsWith("long:") && realId(key.slice(5))) ||
  (key.startsWith("rules:") && label(key.slice(6)));
function validProfile(key, value) {
  if (key === "skills")
    return (
      Array.isArray(value) &&
      value.every(validSkill) &&
      strings(value.map((s) => s.id))
    );
  if (!threadKey(key)) return false;
  if (key.startsWith("long:")) return value === true;
  return (
    validRules(value) ||
    (isDraft(key) &&
      object(value) &&
      Object.keys(value).length === 1 &&
      realId(value.movedTo))
  );
}

function profileId(codexHome) {
  let dir = path.resolve(codexHome);
  try {
    dir = fs.realpathSync.native(dir);
  } catch {
    /* The first launch can precede Codex setup. */
  }
  return createHash("sha256")
    .update(process.platform === "win32" ? dir.toLowerCase() : dir)
    .digest("hex");
}

export function createPreferences({
  home = os.homedir(),
  codexHome = process.env.CODEX_HOME || path.join(home, ".codex"),
  mock = false,
  research = false,
} = {}) {
  const name = mock ? (research ? "research" : "mock") : "workspace";
  const root = path.join(home, ".manystride");
  const dir = path.join(root, "state");
  const file = path.join(dir, name + ".json");
  const profile = mock ? "mock" : profileId(codexHome);
  // Mock thread IDs belong to one running server, even across ports.
  const instance = (mock ? randomUUID() : profile) + ".";
  let threads = {},
    pins = new Map();
  let cached, stamp;
  function checkDirectory() {
    if (!path.isAbsolute(home)) throw Error("Invalid home");
    directory(directory(home, ".manystride"), "state");
  }
  function identity() {
    for (const folder of [root, dir])
      if (!fs.lstatSync(folder).isDirectory())
        throw Error("Invalid preferences directory");
    const stat = fs.lstatSync(file, { throwIfNoEntry: false, bigint: true });
    if (!stat) return null;
    if (!stat.isFile() || stat.nlink !== 1n || stat.size > limit)
      throw Error("Invalid preferences file");
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(
      "-",
    );
  }
  function load() {
    const next = identity();
    if (!next) return null;
    if (stamp === next) return cached;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (
      !object(data) ||
      data.version !== 1 ||
      !label(data.revision) ||
      !object(data.settings) ||
      !Object.entries(data.settings).every(([k, v]) => valid(k, v)) ||
      !object(data.profiles) ||
      !Object.entries(data.profiles).every(
        ([id, values]) =>
          (mock ? id === "mock" : /^[0-9a-f]{64}$/.test(id)) &&
          object(values) &&
          Object.entries(values).every(
            ([k, v]) => validProfile(k, v) && (!mock || k === "skills"),
          ),
      )
    )
      throw Error("Invalid preferences");
    stamp = next;
    cached = data;
    return data;
  }
  function snapshot(data) {
    const values = { ...data.settings, ...data.profiles[profile], ...threads };
    if (mock && values.skills)
      values.skills = values.skills.map((s) => ({
        ...s,
        ...pins.get(s.id),
        sessions: pins.get(s.id)?.sessions ?? [],
      }));
    return { revision: instance + data.revision, values };
  }
  async function read() {
    checkDirectory();
    const data = load();
    if (data) return snapshot(data);
    return locked(file, () => {
      let current = load();
      if (!current) {
        current = {
          version: 1,
          revision: randomUUID(),
          settings: {},
          profiles: {},
        };
        replace(file, current, limit);
      }
      return snapshot(current);
    });
  }
  async function update(changes, revision) {
    if (!Array.isArray(changes) || !changes.length || changes.length > 32)
      throw Error("Invalid preferences patch");
    const keys = new Set();
    for (const item of changes) {
      if (
        !object(item) ||
        !label(item.key) ||
        keys.has(item.key) ||
        !(
          valid(item.key, item.value) ||
          validProfile(item.key, item.value) ||
          (threadKey(item.key) && item.value === null)
        ) ||
        !Object.hasOwn(item, "previous")
      )
        throw Error("Invalid preference");
      keys.add(item.key);
    }
    checkDirectory();
    return locked(file, () => {
      const data = load();
      if (!data) throw Error("Missing preferences");
      const current = snapshot(data);
      // Never replay a queued edit against a different Codex home or mock
      // session if the server restarted at the same address.
      if (revision && !revision.startsWith(instance))
        return { ...current, conflict: true };
      const settings = { ...data.settings };
      const scoped = { ...data.profiles[profile] };
      const transient = { ...threads };
      let nextPins = pins;
      for (const { key, previous, value } of changes) {
        const before = current.values[key] ?? null;
        if (valid(key, value)) {
          settings[key] = value;
        } else if (key === "skills" && mock) {
          nextPins = new Map();
          scoped.skills = value.map((skill) => {
            const { sessions, allowedSessions } = skill;
            nextPins.set(skill.id, {
              sessions,
              ...(allowedSessions && { allowedSessions }),
            });
            return {
              ...skill,
              sessions: [],
              ...(allowedSessions && { allowedSessions: [] }),
            };
          });
        } else {
          const target = mock && key !== "skills" ? transient : scoped;
          // Move the latest saved draft, including edits made while send was in
          // flight. A stale editor must never overwrite a completed redirect.
          if (isDraft(key) && value?.movedTo) {
            const destination = "rules:" + value.movedTo;
            if (!before || before.movedTo === value.movedTo) continue;
            if (before.movedTo || target[destination] || keys.has(destination))
              return { ...current, conflict: true };
            target[destination] = before;
            target[key] = value;
            continue;
          }
          if (isDraft(key) && before?.movedTo)
            return { ...current, conflict: true };
          if (value === null) delete target[key];
          else target[key] = value;
        }
        if (
          !isDeepStrictEqual(before, previous) &&
          !isDeepStrictEqual(before, value)
        )
          return { ...current, conflict: true };
      }
      const next = {
        ...data,
        revision: randomUUID(),
        settings,
        profiles: { ...data.profiles, [profile]: scoped },
      };
      replace(file, next, limit);
      threads = transient;
      pins = nextPins;
      return snapshot(next);
    });
  }
  function revision() {
    try {
      const data = load();
      return data ? instance + data.revision : null;
    } catch {
      // A broken settings file must not interrupt approval and task polling.
      return null;
    }
  }
  return { read, update, revision };
}
