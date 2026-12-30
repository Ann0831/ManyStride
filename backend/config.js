import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const defaultFallbackPorts = Object.freeze([4390, 4391, 4392]);
const defaults = {
  port: 4387,
  fallbackPorts: defaultFallbackPorts,
  mockPort: 4388,
  researchPort: 4389,
  chatgptApp: null,
  codexCli: null,
};

const isPort = (value) =>
  Number.isInteger(value) && value >= 1 && value <= 65535;

// Executable paths must never come from the checkout or the active project.
export function readConfig(home = os.homedir()) {
  if (!path.isAbsolute(home)) throw Error("Invalid ManyStride home directory.");
  const file = path.join(home, ".manystride", "config.json");
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return { ...defaults };
    throw Error(`Cannot read ${file} (${error.code}).`);
  }
  let input;
  try {
    input = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error(`Invalid JSON in ${file}.`);
  }
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error(`Expected a JSON object in ${file}.`);
  const config = { ...defaults };
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(defaults, key))
      throw Error(`Unknown setting "${key}" in ${file}.`);
    if (key === "fallbackPorts") {
      if (!Array.isArray(value) || !value.every(isPort))
        throw Error(
          `fallbackPorts in ${file} must be an array of integers from 1 to 65535.`,
        );
    } else if (defaults[key] === null) {
      if (
        value !== null &&
        (typeof value !== "string" ||
          !path.isAbsolute(value) ||
          (process.platform === "win32" && path.parse(value).root.length < 2) ||
          value.includes("\0"))
      )
        throw Error(`${key} in ${file} must be an absolute path or null.`);
    } else if (!isPort(value)) {
      throw Error(`${key} in ${file} must be an integer from 1 to 65535.`);
    }
    config[key] = value;
  }
  const { port, mockPort, researchPort } = config;
  if (new Set([port, mockPort, researchPort]).size !== 3)
    throw Error(
      `port, mockPort and researchPort in ${file} must be different.`,
    );
  return config;
}

// Keep the same settings for the lifetime of each server, including reconnects.
let current;
export function userConfig() {
  return (current ??= readConfig());
}

export function modePort({ mock, research }, config = userConfig()) {
  const key = research ? "researchPort" : mock ? "mockPort" : "port";
  return config[key] ?? defaults[key];
}

// The macOS launchers only need the port. Never evaluate JSON as shell code.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const mock = process.argv.includes("--mock");
    const research = mock && process.argv.includes("--research");
    console.log(modePort({ mock, research }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
