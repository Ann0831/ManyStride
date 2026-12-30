import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createPreferences } from "../backend/preferences.js";

export function testEnv(t) {
  const home = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "manystride-settings-")),
  );
  t.after(() =>
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }),
  );
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: path.join(home, ".codex"),
  };
}

export async function preferencesAt(base, values, mock = false) {
  async function post(op, args) {
    const response = await fetch(base + "/api", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ op, mock, ...args }),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const snapshot = await post("preferences/read");
  if (!values) return snapshot.values;
  const changes = Object.entries(values).map(([key, value]) => ({
    key,
    value,
    previous: snapshot.values[key] ?? null,
  }));
  const next = await post("preferences/update", {
    changes,
    revision: snapshot.revision,
  });
  assert.ok(!next.conflict);
  return next.values;
}

// Route-only browser tests still use the real, isolated file store.
export async function preferenceRoute(t, page, values = {}) {
  const prefs = createPreferences({ home: testEnv(t).HOME });
  await prefs.read();
  if (Object.keys(values).length)
    await prefs.update(
      Object.entries(values).map(([key, value]) => ({
        key,
        value,
        previous: null,
      })),
    );
  await page.route("**/api", async (route) => {
    const { op, changes, revision } = route.request().postDataJSON();
    if (op === "preferences/read")
      return route.fulfill({ json: await prefs.read() });
    if (op === "preferences/update")
      return route.fulfill({ json: await prefs.update(changes, revision) });
    return route.fallback();
  });
  return prefs;
}
