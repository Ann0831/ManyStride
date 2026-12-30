import brand from "../shared/brand.json" with { type: "json" };
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
// Pass the name and starting directory into AppleScript, as data in argv.
const picker = `
on run argv
  activate
  try
    if (count of argv) > 1 then
      set chosen to choose folder with prompt (item 1 of argv) default location (POSIX file (item 2 of argv))
    else
      set chosen to choose folder with prompt (item 1 of argv)
    end if
    return POSIX path of chosen
  on error number -128
    return ""
  end try
end run`;

let picking = false;
export async function chooseProjectFolder(cwd, execute = run) {
  if (picking) throw Error("請先完成目前的資料夾選擇。");
  picking = true;
  try {
    const args = ["-e", picker, brand.name];
    if (
      typeof cwd === "string" &&
      isAbsolute(cwd) &&
      (await stat(cwd).catch(() => null))?.isDirectory()
    )
      args.push(cwd);
    const { stdout } = await execute("/usr/bin/osascript", args, {
      timeout: 300000,
    });
    const path = stdout.replace(/\n$/, "").replace(/(.)\/$/, "$1");
    if (!path) return null;
    if (
      !isAbsolute(path) ||
      /[\r\n]/.test(path) ||
      !(await stat(path)).isDirectory()
    )
      throw Error();
    return path;
  } catch {
    throw Error("無法選擇資料夾，請重試或直接輸入路徑。");
  } finally {
    picking = false;
  }
}
