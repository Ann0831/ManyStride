// Node only. A successful build publishes its HTML and asset allowlist together.
// Failed builds never replace the version currently served to open workspaces.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = path.join(root, "dist");
const releaseFile = path.join(dist, ".vite", "published.json");
const types = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

export function sourceVersion() {
  // Prebuilt distributions can omit both the source tree and Vite itself.
  const directory = path.join(root, "frontend", "src");
  if (!fs.existsSync(directory)) return null;
  const hash = createHash("sha256");
  const sources = [
    "frontend/index.html",
    "shared/brand.json",
    "shared/card-progress.cjs",
    "shared/history-page.cjs",
    "shared/uploads.cjs",
    "shared/file-citations.cjs",
    "shared/skill-names.cjs",
    "shared/versions.js",
    "package.json",
    "package-lock.json",
    "backend/frontend-assets.js",
    "vite.config.js",
    ...fs
      .readdirSync(directory, { recursive: true })
      .filter((file) => /\.(?:[cm]?js|css|json)$/.test(file))
      .map((file) => path.join("frontend", "src", file)),
  ];
  for (const file of sources.sort()) {
    hash
      .update(file)
      .update("\0")
      .update(fs.readFileSync(path.join(root, file)))
      .update("\0");
  }
  return hash.digest("hex");
}

function validate({ html, files }) {
  if (
    !html.includes("<body>") ||
    !files.some((file) => file.endsWith(".woff2"))
  )
    throw Error("Incomplete frontend build");
  for (const file of files) {
    // Only content-hashed assets emitted by Vite, never an arbitrary dist path.
    if (
      !/^assets\/[\w-]+-[\w-]{8}\.(?:css|js|woff2?|ttf)$/.test(file) ||
      !fs.lstatSync(path.join(dist, file)).isFile()
    )
      throw Error("Invalid frontend asset");
  }
}

export function publishFrontend(version) {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(dist, ".vite/manifest.json"), "utf8"),
  );
  const entry = manifest["index.html"];
  const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  const files = new Set();
  for (const { file, css = [], assets = [] } of Object.values(manifest))
    for (const name of [file, ...css, ...assets]) files.add(name);
  if (
    !entry?.isEntry ||
    !entry.css?.length ||
    ![entry.file, ...entry.css].every((file) =>
      html.includes('"/' + file + '"'),
    )
  )
    throw Error("Missing frontend entry");
  const release = { version, html, files: [...files] };
  validate(release);
  const temp = releaseFile + "." + process.pid;
  fs.writeFileSync(temp, JSON.stringify(release));
  fs.renameSync(temp, releaseFile);
}

function readRelease() {
  const release = JSON.parse(fs.readFileSync(releaseFile, "utf8"));
  validate(release);
  return release;
}

export async function openFrontend() {
  let current;
  try {
    current = readRelease();
  } catch {
    // A missing or incomplete release needs to be built from source.
  }
  try {
    const version = sourceVersion();
    if (!current || (version && version !== current.version)) {
      const { build } = await import("vite");
      // The server's first stdout line must remain its URL.
      await build({
        configFile: path.join(root, "vite.config.js"),
        logLevel: "silent",
      });
      current = readRelease();
    }
  } catch (error) {
    if (!current)
      throw new Error("前端尚未建置，請執行 npm ci 和 npm run build。", {
        cause: error,
      });
    console.warn("前端建置失敗，沿用上一版。", error.message);
  }

  return (url, mock = false) => {
    if (url === "/") {
      // Pick up build:watch updates without restarting the desktop connection.
      try {
        current = readRelease();
      } catch {
        /* keep the last valid release */
      }
      const body = mock
        ? current.html.replace("<body>", "<body data-mock>")
        : current.html;
      return { body, contentType: "text/html; charset=utf-8" };
    }
    if (!url.startsWith("/") || !current.files.includes(url.slice(1)))
      return null;
    return {
      body: fs.readFileSync(path.join(dist, url.slice(1))),
      contentType: types[path.extname(url)],
    };
  };
}

// Only a user-launched .command may install dependencies. Server processes,
// tests and packaged installations can use the published build without Vite.
if (
  process.argv[1] === fileURLToPath(import.meta.url) &&
  process.argv[2] === "--prepare"
) {
  const { spawnSync } = await import("node:child_process");
  const missing = (name) =>
    !fs.existsSync(path.join(root, "node_modules", name, "package.json"));
  let prebuilt = false;
  try {
    const version = sourceVersion();
    const release = readRelease();
    prebuilt = !version || version === release.version;
  } catch {
    // A source checkout without dist needs the development dependencies.
  }
  if (
    ["ws", "yaml", "markdown-it"].some(missing) ||
    (!prebuilt && ["vite", "katex"].some(missing))
  ) {
    const options = { cwd: root, stdio: "inherit" };
    const check = spawnSync("npm", ["--version"], {
      cwd: root,
      timeout: 15000,
    });
    if (check.status !== 0) {
      console.error("npm unavailable. / 找不到可用的 npm。");
      process.exitCode = 78; // Ask the launcher for a private Node + npm runtime.
    } else {
      console.log("Installing project packages… / 正在安裝專案套件…");
      const result = spawnSync(
        "npm",
        [
          "ci",
          prebuilt ? "--omit=dev" : "--include=dev",
          "--include=optional",
          "--ignore-scripts",
          "--no-fund",
          "--no-audit",
        ],
        options,
      );
      if (result.error) console.error(result.error.message);
      if (result.status !== 0) process.exitCode = 1;
    }
  }
}
