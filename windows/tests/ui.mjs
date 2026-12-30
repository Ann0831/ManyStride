import { root } from "../build/release.mjs";
import { fixture } from "./fixture.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const { dir, clean } = fixture();
try {
  fs.mkdirSync(path.join(dir, "tests"));
  const tests = [
    "sessions",
    "preferences",
    "i18n",
    "layout",
    "workspace",
    "mock-backend",
    "frontend-actions",
    "frontend-runtime",
  ].map((name) => "tests/" + name + ".test.js");
  for (const file of [...tests, "tests/preferences-fixture.js"])
    fs.copyFileSync(path.join(root, file), path.join(dir, file));
  execFileSync(
    process.execPath,
    ["--test", "--test-timeout=60000", "--test-concurrency=1", ...tests],
    { cwd: dir, stdio: "inherit" },
  );
} finally {
  clean();
}
