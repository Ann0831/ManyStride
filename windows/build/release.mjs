import brand from "../../shared/brand.json" with { type: "json" };
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { adapt } from "./adapt.mjs";

export const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file));
const hash = (...buffers) => {
  const sha = createHash("sha256");
  for (const b of buffers) sha.update(b).update("\0");
  return sha.digest("hex").slice(0, 24);
};
const adapters = {
  "backend/environment.js": "windows/adapters/environment.js",
  "backend/system.js": "windows/adapters/system.js",
  "backend/paths.js": "windows/adapters/paths.js",
  "backend/transport.js": "windows/desktop/transport.js",
  "backend/host.js": "windows/desktop/host.js",
  "backend/Wrapper.cs": "windows/desktop/Wrapper.cs",
};

function inventory() {
  const files = [
    "VERSION",
    "package.json",
    "package-lock.json",
    "vite.config.js",
    "frontend/index.html",
  ];
  for (const dir of ["backend", "shared", "frontend/src"]) {
    for (const name of fs.readdirSync(path.join(root, dir), {
      recursive: true,
    })) {
      const rel = dir + "/" + name.replaceAll("\\", "/");
      if (
        !/\.(?:[cm]?js|json|css)$/.test(rel) &&
        !/^backend\/mock\/(?:day|night)\.jpg$|^backend\/mock\/(?:dirac|lora)\.png$/.test(
          rel,
        )
      )
        continue;
      if (
        !["backend/desktop-host.js", "backend/project-folder.js"].includes(rel)
      )
        files.push(rel);
    }
  }
  return [...new Set([...files, ...Object.keys(adapters)])]
    .sort()
    .map((file) => [file, read(adapters[file] || file)]);
}
export function prepareSources(destination, files = inventory()) {
  fs.mkdirSync(destination);
  for (const [file, data] of files) {
    const out = path.join(destination, file);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const contents = /\.(?:[cm]?js|json|html)$/.test(file)
      ? adapt(file, data.toString("utf8"))
      : data;
    fs.writeFileSync(out, contents, { flag: "wx" });
  }
}

function npmInstall(cwd) {
  const options = { cwd, stdio: "inherit", windowsHide: true };
  const args = [
    "ci",
    "--ignore-scripts",
    "--include=dev",
    "--include=optional",
    "--no-audit",
    "--no-fund",
  ];
  if (process.platform !== "win32") return execFileSync("npm", args, options);
  const npm = path.join(
    path.dirname(process.execPath),
    "node_modules",
    "npm",
    "bin",
    "npm-cli.js",
  );
  if (fs.existsSync(npm))
    return execFileSync(process.execPath, [npm, ...args], options);
  // No user-controlled values on the command line. Use npm.cmd only for nonstandard installations.
  execFileSync(
    process.env.ComSpec || "cmd.exe",
    ["/d", "/s", "/c", "npm.cmd " + args.join(" ")],
    options,
  );
}

function dependencies(base, key) {
  const dir = path.join(base, "runtime", key);
  if (fs.existsSync(path.join(dir, ".installed"))) return dir;
  const stage = dir + "-" + randomUUID();
  fs.mkdirSync(stage, { recursive: true });
  try {
    for (const name of ["package.json", "package-lock.json"])
      fs.writeFileSync(path.join(stage, name), read(name));
    console.log("Installing " + brand.name + " packages with npm...");
    try {
      npmInstall(stage);
    } catch (error) {
      console.error(
        "Could not install " +
          brand.name +
          " packages. Check network access and permissions for %LOCALAPPDATA%." +
          "\nInstall Node.js LTS with npm from https://nodejs.org/en/download/ if needed." +
          "\nTo download the packages manually, run npm ci --ignore-scripts --include=dev --include=optional in a fresh project copy, then retry the launcher." +
          "\nAsk ChatGPT or Codex for help with the error above. Remove personal paths and secrets first.",
      );
      throw error;
    }
    fs.writeFileSync(path.join(stage, ".installed"), key);
    fs.renameSync(stage, dir);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  return dir;
}

export async function lock(base, name, work) {
  fs.mkdirSync(base, { recursive: true });
  const file = path.join(base, name + ".lock");
  for (let i = 0; i < 600; i++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: "wx" });
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      try {
        const owner = Number(fs.readFileSync(file, "utf8"));
        if (owner > 0) process.kill(owner, 0);
        else if (Date.now() - fs.statSync(file).mtimeMs > 5000)
          fs.unlinkSync(file);
      } catch (e) {
        if (e.code === "ESRCH") fs.rmSync(file, { force: true });
      }
      await delay(300);
      continue;
    }
    try {
      return await work();
    } finally {
      fs.rmSync(file, { force: true });
    }
  }
  throw Error(
    "Another " + brand.name + " launch is still preparing. Try again shortly.",
  );
}

export function buildFrontend(cwd) {
  // Don't publish a valid UI backed by an incomplete or unparseable server.
  for (const name of [
    "server.js",
    "workspace-port.js",
    "private-files.js",
    "preferences.js",
    "desktop-session.js",
    "bridge.js",
    "host.js",
    "mock/backend.js",
  ]) {
    execFileSync(
      process.execPath,
      ["--check", path.join(cwd, "backend", name)],
      { cwd, windowsHide: true },
    );
  }
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import {build} from "vite"; await build({logLevel:"warn"})',
    ],
    { cwd, stdio: "inherit", windowsHide: true },
  );
  const manifest = JSON.parse(
    fs.readFileSync(path.join(cwd, "dist", ".vite", "published.json"), "utf8"),
  );
  if (
    !manifest.files.length ||
    !manifest.files.every((file) =>
      fs.statSync(path.join(cwd, "dist", file)).isFile(),
    )
  )
    throw Error("Incomplete Vite build");
}

export async function prepare(base) {
  return lock(path.join(base, "cache"), "build", () => {
    const files = inventory();
    const deps = hash(
      read("package.json"),
      read("package-lock.json"),
      process.platform,
      process.arch,
      process.versions.modules,
    );
    const version = hash(
      deps,
      read("windows/build/adapt.mjs"),
      read("windows/build/release.mjs"),
      ...files.flat(),
    );
    const parent = dependencies(base, deps);
    const dir = path.join(parent, version);
    if (!fs.existsSync(path.join(dir, ".ready"))) {
      const stage = dir + "-" + randomUUID();
      try {
        prepareSources(stage, files);
        buildFrontend(stage);
        fs.writeFileSync(path.join(stage, ".ready"), version);
        fs.renameSync(stage, dir);
      } finally {
        fs.rmSync(stage, { recursive: true, force: true });
      }
    }
    const record = path.join(base, "cache", "last-good.json");
    fs.writeFileSync(record + ".tmp", JSON.stringify({ deps, version }));
    fs.renameSync(record + ".tmp", record);
    return dir;
  });
}
export function previous(base) {
  const { deps, version } = JSON.parse(
    fs.readFileSync(path.join(base, "cache", "last-good.json"), "utf8"),
  );
  if (![deps, version].every((s) => /^[a-f0-9]{24}$/.test(s)))
    throw Error("Invalid cached version");
  const dir = path.join(base, "runtime", deps, version);
  if (fs.readFileSync(path.join(dir, ".ready"), "utf8") !== version)
    throw Error("Incomplete release");
  return dir;
}
