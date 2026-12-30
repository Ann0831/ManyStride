import test from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const mac = { skip: process.platform !== "darwin" };
const runtime = path.resolve("backend/runtime.zsh");

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "Parallel 測試 "));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  return (script, env = {}) =>
    spawnSync("/bin/zsh", ["-fc", 'source "$RUNTIME" || exit 1\n' + script], {
      cwd,
      timeout: 15000,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", HOME: cwd, RUNTIME: runtime, ...env },
    });
}

test(
  "private runtime verifies and publishes once in a user folder",
  mac,
  (t) => {
    const run = fixture(t);
    const result = run(String.raw`
    set -e
    mkdir -p sample/bin
    for item in npm node; do
      echo '#!/bin/sh' >sample/bin/$item
      chmod +x sample/bin/$item
    done
    tar -czf fixture.tgz sample
    function manystride_fetch_node() { echo download; cp fixture.tgz "$2"; }
    hash=$(LC_ALL=C shasum -a 256 <fixture.tgz | cut -d " " -f1)
    manystride_unpack_node "$HOME/Local data" sample "$hash"
    manystride_unpack_node "$HOME/Local data" sample never
    [[ -x "$HOME/Local data/sample/bin/node" ]]
  `);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "download");
  },
);

test(
  "checksum and network failure stop setup before extraction with help",
  mac,
  (t) => {
    const run = fixture(t);
    for (const action of ['echo corrupt > "$2"', "return 7"]) {
      const result = run(
        "function manystride_find_node() { return 1; }\n" +
          "function manystride_fetch_node() { " +
          action +
          "; }\n" +
          "manystride_runtime",
      );
      assert.equal(result.status, 1);
      if (action.includes("corrupt")) assert.match(result.stderr, /SHA-256/);
      assert.match(result.stderr, /nodejs.org\/en\/download/);
      assert.match(result.stderr, /ChatGPT or Codex/);
    }
  },
);

test(
  "a missing npm retries with a private runtime, package failures keep the error",
  mac,
  (t) => {
    const run = fixture(t);
    const result = run(
      String.raw`
    mkdir backend
    cp "$RUNTIME:h/frontend-assets.js" backend/
    echo '{"type":"module"}' >package.json
    function manystride_private_node() {
      echo retry
      cat > npm <<'SH'
#!/bin/sh
if [ "$1" = "--version" ]; then exit 0; fi
echo "npm failure $*" >&2
exit 2
SH
      chmod +x npm
      export PATH="$HOME:$PATH"
    }
    manystride_prepare
  `,
      { MANYSTRIDE_NODE: process.execPath },
    );
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout.split("retry").length, 2);
    assert.match(
      result.stderr,
      /npm failure ci --include=dev --include=optional --ignore-scripts/,
    );
    assert.match(result.stderr, /ChatGPT or Codex/);
  },
);
