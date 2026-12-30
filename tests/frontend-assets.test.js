import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { openFrontend, sourceVersion } from "../backend/frontend-assets.js";

const entryScript = (html) => html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];

test("a broken build keeps the published UI and a later build refreshes it", async (t) => {
  // Put the isolated checkout under the project so it can resolve Vite from node_modules.
  fs.mkdirSync("tmp", { recursive: true });
  const fixture = fs.mkdtempSync(path.resolve("tmp/frontend-"));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const file = (name) => path.join(fixture, name);
  for (const name of [
    "package.json",
    "package-lock.json",
    "backend/frontend-assets.js",
    "vite.config.js",
    "frontend/index.html",
    "frontend/src/style.css",
    "shared/card-progress.cjs",
    "shared/history-page.cjs",
    "shared/uploads.cjs",
    "shared/file-citations.cjs",
    "shared/skill-names.cjs",
    "shared/versions.js",
    "shared/brand.json",
  ]) {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.copyFileSync(name, file(name));
  }
  const source = file("frontend/src/bootstrap.js");
  const code =
    "import 'katex/dist/katex.min.css'; import './style.css'; document.title = ";
  fs.writeFileSync(source, code + "'one';");
  const { openFrontend } = await import(
    pathToFileURL(file("backend/frontend-assets.js"))
  );
  const running = await openFrontend();
  const first = entryScript(running("/").body);
  assert.match(first, /^\/assets\//);
  const published = file("dist/.vite/published.json");
  const initial = fs.statSync(published).ino;
  await openFrontend();
  assert.equal(fs.statSync(published).ino, initial);
  const stylesheet = file("frontend/src/style.css");
  const initialPage = running("/").body;
  const brandFile = file("shared/brand.json");
  const previousBrand = fs.readFileSync(brandFile);
  fs.writeFileSync(brandFile, JSON.stringify({ name: "Research & Studio" }));
  await openFrontend();
  const renamed = running("/").body;
  assert.ok(
    renamed.includes("<title>Research &amp; Studio · Workspace</title>"),
  );
  assert.ok(renamed.includes("<span>Research &amp; Studio</span>"));
  assert.ok(renamed.includes("data-manystride-workspace"));
  assert.ok(renamed.includes("data-parallel-workspace"));
  fs.writeFileSync(brandFile, previousBrand);
  await openFrontend();
  assert.equal(running("/").body, initialPage);
  const original = fs.readFileSync(stylesheet);
  fs.appendFileSync(stylesheet, "\nbody { padding: 2px; }");
  await openFrontend();
  assert.notEqual(running("/").body, initialPage);
  fs.writeFileSync(stylesheet, original);
  await openFrontend();
  assert.equal(running("/").body, initialPage);
  const entry = file("frontend/index.html");
  const markup = fs.readFileSync(entry, "utf8");
  fs.writeFileSync(entry, markup.replace("<title>", "<title>Changed "));
  await openFrontend();
  assert.match(running("/").body, /<title>Changed /);
  fs.writeFileSync(source, "import './deliberately-missing.js'");
  const warn = t.mock.method(console, "warn", () => {});
  const fallback = await openFrontend();
  assert.equal(warn.mock.calls.length, 1);
  assert.equal(entryScript(fallback("/").body), first);
  assert.match(fallback(first).body.toString(), /one/);
  fs.writeFileSync(source, code + "'two';");
  await openFrontend();
  const next = entryScript(running("/").body);
  assert.notEqual(next, first);
  assert.match(running(next).body.toString(), /two/);
  assert.equal(running(first), null);
  fs.renameSync(file("frontend"), file("source-backup"));
  const packaged = await openFrontend();
  assert.equal(entryScript(packaged("/").body), next);
  assert.equal(warn.mock.calls.length, 1);
});

test("only published frontend assets are served, with the same bundle in both Mock modes", async (t) => {
  const load = await openFrontend();
  // A fallback to an older, still-working build must not mask migration errors.
  const published = JSON.parse(
    fs.readFileSync("dist/.vite/published.json", "utf8"),
  );
  assert.equal(published.version, sourceVersion());
  const html = load("/").body;
  assert.ok(html.includes("<body>"));
  const script = entryScript(html);
  const css = html.match(/href="(\/assets\/[^"]+\.css)"/)[1];
  const imports = [...html.matchAll(/href="(\/assets\/[^"]+\.js)"/g)].map(
    ([, url]) => url,
  );
  const font = load(css)
    .body.toString()
    .match(/\/assets\/KaTeX_[\w-]+\.woff2/)[0];
  for (const flags of [["--mock"], ["--mock", "--research"]]) {
    const server = spawn(
      process.execPath,
      ["backend/server.js", "--port=0", ...flags],
      {
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    t.after(() => server.kill());
    const base = await Promise.race([
      once(server.stdout, "data").then(([line]) => line.toString().trim()),
      once(server, "exit").then(() => {
        throw Error("Mock server stopped");
      }),
    ]);
    const page = await fetch(base);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), html.replace("<body>", "<body data-mock>"));
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(
      page.headers.get("content-security-policy"),
      /default-src 'self'/,
    );
    for (const [url, mime] of [
      [script, "text/javascript"],
      ...imports.map((url) => [url, "text/javascript"]),
      [css, "text/css"],
      [font, "font/woff2"],
    ]) {
      const asset = await fetch(base + url);
      assert.equal(asset.status, 200);
      assert.ok(asset.headers.get("content-type").startsWith(mime));
      assert.match(asset.headers.get("cache-control"), /immutable/);
      assert.ok((await asset.arrayBuffer()).byteLength > 0);
    }
    for (const url of [
      "/app.js",
      "/frontend/index.html",
      "/frontend/src/bootstrap.js",
      "/frontend/src/style.css",
      "/src/bootstrap.js",
      "/src/style.css",
      "/tests/workspace.test.js",
      "/scripts/probe.mjs",
      "/videos/sample.mp4",
      "/node_modules/katex/dist/katex.min.js",
      "/assets/absent-abcdefgh.js",
      "/.env",
      "/.vite/manifest.json",
      "/.vite/published.json",
      "/server.js",
      "/backend/server.js",
      "/backend/desktop-cli",
      "/backend/mock/day.jpg",
      "/shared/file-citations.cjs",
      "/progress",
    ]) {
      assert.equal((await fetch(base + url)).status, 403, url);
    }
    server.kill();
  }
});
