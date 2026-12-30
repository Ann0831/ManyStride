import { tmpdir } from "node:os";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { root, prepareSources, buildFrontend } from "../build/release.mjs";

export function fixture() {
  const base = fs.mkdtempSync(path.join(tmpdir(), "parallel-win-"));
  const dir = path.join(base, "Windows 中文 & UI");
  const clean = () =>
    fs.rmSync(base, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  try {
    fs.symlinkSync(
      path.join(root, "node_modules"),
      path.join(base, "node_modules"),
      "junction",
    );
    prepareSources(dir);
    buildFrontend(dir);
    return {
      base,
      dir,
      clean,
      load: (file) => import(pathToFileURL(path.join(dir, file))),
    };
  } catch (e) {
    clean();
    throw e;
  }
}
