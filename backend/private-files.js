import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

export function directory(parent, name) {
  const dir = path.join(parent, name);
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  if (!fs.lstatSync(dir).isDirectory())
    throw Error("Invalid private directory");
  return dir;
}

// Serialize the entire read/compare/replace across servers on different ports.
// A waiting launcher may reclaim a lock only after its owner has exited.
export async function locked(file, work, attempts = 100) {
  const lock = file + ".lock";
  for (let n = 0; n < attempts; n++) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const stat = fs.lstatSync(lock);
        if (!stat.isFile() || stat.size > 20) throw error;
        const pid = Number(fs.readFileSync(lock, "utf8"));
        if (Number.isSafeInteger(pid) && pid > 0) {
          try {
            process.kill(pid, 0);
          } catch (e) {
            if (e.code === "ESRCH" && fs.lstatSync(lock).ino === stat.ino)
              fs.unlinkSync(lock);
          }
        }
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      await wait(20);
      continue;
    }
    try {
      return await work();
    } finally {
      fs.unlinkSync(lock);
    }
  }
  throw Error("File busy");
}

export function replace(file, data, limit) {
  const text = JSON.stringify(data, null, 2) + "\n";
  if (Buffer.byteLength(text) > limit) throw Error("File too large");
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temp, text, { flag: "wx", mode: 0o600, flush: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
