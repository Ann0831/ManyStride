import { readFile } from "node:fs/promises";
import {
  isNewerRelease,
  releaseLine,
  releaseRepository,
} from "../shared/versions.js";

const unavailable = { status: "unavailable" };

// The Windows launcher stages VERSION alongside the running server. Keep that
// value even if the user updates the original checkout while the server is live.
async function source() {
  if (process.env.MANYSTRIDE_PREVIOUS === "1") return null;
  const file = new URL("../VERSION", import.meta.url);
  return (await readFile(file, "utf8")).trim();
}

async function mainVersion() {
  // ZIP installs and Git checkouts use the same public release channel.
  const response = await fetch(
    `https://raw.githubusercontent.com/${releaseRepository}/main/VERSION`,
    { redirect: "error", signal: AbortSignal.timeout(10000) },
  );
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return null;
  }
  // A version is a single short line. Stop reading unexpected large responses.
  let version = "";
  for await (const chunk of response.body) {
    if (version.length + chunk.length > 128) return null;
    version += Buffer.from(chunk).toString("utf8");
  }
  return version.trim();
}

export function createUpdateCheck({
  local = source,
  remote = mainVersion,
  now = Date.now,
} = {}) {
  const started = local().catch(() => null);
  let pending,
    cached,
    expires = 0;
  async function check() {
    const current = await started;
    const installed = releaseLine(current);
    if (!installed) return unavailable;
    const latest = await remote();
    const available = releaseLine(latest);
    if (!available) return unavailable;
    return isNewerRelease(installed, available)
      ? { status: "update", current, latest }
      : { status: "current" };
  }
  // All tabs share one lookup. Keep failures quiet and retry on the next check.
  return () => {
    if (now() < expires) return cached;
    const checkedAt = now();
    return (pending ??= check()
      .catch(() => unavailable)
      .then((result) => {
        cached = result;
        // Allow for timer jitter between the browser poll and the server.
        expires =
          checkedAt + (result.status === "unavailable" ? 60000 : 14 * 60000);
        pending = null;
        return result;
      }));
  };
}
