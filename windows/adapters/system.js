import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import fs from "node:fs";

const shell = path.join(
  process.env.SystemRoot || "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
const flags = ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command"];
const init =
  "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); ";
// Commands are fixed strings. Never splice paths, URLs or model output into scripts.
export function system(command, data = {}, timeout = 15000) {
  return execFileSync(shell, [...flags, init + command], {
    env: { ...process.env, ...data },
    windowsHide: true,
    encoding: "utf8",
    timeout,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
async function run(command, value, timeout = 15000) {
  const { stdout } = await promisify(execFile)(
    shell,
    [...flags, init + command],
    {
      windowsHide: true,
      encoding: "utf8",
      env: { ...process.env, MANYSTRIDE_VALUE: value },
      timeout,
    },
  );
  return stdout.trim();
}

export function preparePrivate(directory) {
  system(
    String.raw`
    $dir=$env:MANYSTRIDE_PRIVATE_DIR
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl=[Security.AccessControl.DirectorySecurity]::new()
    $acl.SetOwner($sid)
    $acl.SetAccessRuleProtection($true,$false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    $folder=[IO.DirectoryInfo]::new($dir)
    if (!$folder.Exists) { $folder.Create($acl) }
    if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Invalid private directory'}
    $folder.SetAccessControl($acl)
  `,
    { MANYSTRIDE_PRIVATE_DIR: directory },
  );
}

let picking = false;
export async function chooseProjectFolder(cwd) {
  if (picking) throw Error("請先完成目前的資料夾選擇。");
  picking = true;
  try {
    const dir = await run(
      `
      Add-Type -AssemblyName System.Windows.Forms
      $picker=New-Object System.Windows.Forms.FolderBrowserDialog
      try {
        if([IO.Directory]::Exists($env:MANYSTRIDE_VALUE)){$picker.SelectedPath=$env:MANYSTRIDE_VALUE}
        if($picker.ShowDialog() -eq 'OK'){$picker.SelectedPath}
      } finally {$picker.Dispose()}
    `,
      typeof cwd === "string" ? cwd : "",
      300000,
    );
    if (!dir) return null;
    if (!path.isAbsolute(dir) || !fs.statSync(dir).isDirectory()) throw Error();
    return fs.realpathSync.native(dir);
  } catch {
    throw Error("無法選擇資料夾，請重試或直接輸入路徑。");
  } finally {
    picking = false;
  }
}
export async function launchFile(_program, [value]) {
  await run(
    `
    $info=New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName=$env:MANYSTRIDE_VALUE
    $info.UseShellExecute=$true
    [void][Diagnostics.Process]::Start($info)
  `,
    value,
  );
}
export function supportsDesktopLinks() {
  try {
    return (
      system(
        "Test-Path 'Registry::HKEY_CLASSES_ROOT\\codex\\shell\\open\\command'",
      ) === "True"
    );
  } catch {
    return false;
  }
}
