import {
  launcherName,
  launcherSuffix,
  previousNames,
  readBrand,
} from "../../scripts/launchers.mjs";
import fs from "node:fs";
import path from "node:path";
import { system } from "../adapters/system.js";

// Render the three favicon strokes into a 32-bit Windows ICO without external tools.
export function workspaceIcon() {
  const n = 64,
    pixels = n * n * 4,
    mask = (n * n) / 8;
  const b = Buffer.alloc(22 + 40 + pixels + mask);
  b.writeUInt16LE(1, 2);
  b.writeUInt16LE(1, 4);
  b[6] = b[7] = n;
  b.writeUInt16LE(1, 10);
  b.writeUInt16LE(32, 12);
  b.writeUInt32LE(b.length - 22, 14);
  b.writeUInt32LE(22, 18);
  b.writeUInt32LE(40, 22);
  b.writeInt32LE(n, 26);
  b.writeInt32LE(n * 2, 30);
  b.writeUInt16LE(1, 34);
  b.writeUInt16LE(32, 36);
  b.writeUInt32LE(pixels, 42);
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++) {
      const x = (col + 0.5) / 2,
        y = (n - row - 0.5) / 2;
      if (
        Math.hypot(
          Math.max(Math.abs(x - 16) - 6, 0),
          Math.max(Math.abs(y - 16) - 6, 0),
        ) > 10
      )
        continue;
      const white = [7, 13, 19].some((a) => {
        const t = Math.max(0, Math.min(1, ((x - a) * 6 - (y - 22) * 12) / 180));
        return Math.hypot(x - a - 6 * t, y - 22 + 12 * t) <= 1.6;
      });
      b.writeUInt32LE(
        white ? 0xffffffff : 0xff6355e9,
        62 + (row * n + col) * 4,
      );
    }
  return b;
}

export function shortcut(base, root, execute = system) {
  const name = launcherName();
  const suffix = launcherSuffix("cmd");
  const target = path.join(root, name + suffix);
  if (!fs.lstatSync(target, { throwIfNoEntry: false })?.isFile()) return;
  const oldIcon = path.join(base, "cache", "Parallel.ico");
  const icon = fs.existsSync(oldIcon)
    ? oldIcon
    : path.join(base, "cache", "ManyStride.ico");
  if (!fs.existsSync(icon)) fs.writeFileSync(icon, workspaceIcon());
  execute(
    `
    $desktop=[Environment]::GetFolderPath('DesktopDirectory')
    if (!$desktop -or ![IO.Directory]::Exists($desktop)) { return }
    $target=$env:MANYSTRIDE_TARGET
    $root=[IO.Path]::GetDirectoryName($target)
    $path=Join-Path $desktop ($env:MANYSTRIDE_LINK_NAME+'.lnk')
    $shell=New-Object -ComObject WScript.Shell
    function Get-WorkspaceLink($file,$name) {
      if (![IO.File]::Exists($file)) { return }
      if ([IO.File]::GetAttributes($file) -band [IO.FileAttributes]::ReparsePoint) { return }
      $link=$shell.CreateShortcut($file)
      if (!$link.TargetPath -or $link.Arguments -or $link.Description) { return }
      $leaf=[IO.Path]::GetFileName($link.TargetPath)
      if ($leaf -ne ($name+'.cmd') -and $leaf -ne ($name+$env:MANYSTRIDE_LAUNCHER_SUFFIX)) { return }
      if ($link.WorkingDirectory -ne [IO.Path]::GetDirectoryName($link.TargetPath)) { return }
      if (($link.IconLocation -replace '\\s*,\\s*0$','') -ne $env:MANYSTRIDE_ICON) { return }
      return $link
    }
    if (Test-Path -LiteralPath $path) {
      $link=Get-WorkspaceLink $path $env:MANYSTRIDE_LINK_NAME
      if (!$link) { return }
      if ($link.TargetPath -ne $target) {
        $link.TargetPath=$target
        $link.WorkingDirectory=$root
        $link.Save()
      }
    } else {
      # Publish without overwriting an item that appeared during creation.
      $temp=Join-Path $desktop ([guid]::NewGuid().ToString()+'.lnk')
      try {
        $link=$shell.CreateShortcut($temp)
        $link.TargetPath=$target
        $link.WorkingDirectory=$root
        $link.IconLocation=$env:MANYSTRIDE_ICON+',0'
        $link.Save()
        [IO.File]::Move($temp,$path)
      } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
      }
    }
    if ((Get-WorkspaceLink $path $env:MANYSTRIDE_LINK_NAME).TargetPath -ne $target) { return }
    foreach ($old in (ConvertFrom-Json -InputObject $env:MANYSTRIDE_OLD_NAMES)) {
      $prior=Join-Path $desktop ($old+'.lnk')
      $link=Get-WorkspaceLink $prior $old
      if ($link -and $link.WorkingDirectory -eq $root -and !(Test-Path -LiteralPath $link.TargetPath)) {
        [IO.File]::Delete($prior)
      }
    }
  `,
    {
      MANYSTRIDE_TARGET: target,
      MANYSTRIDE_LINK_NAME: name,
      MANYSTRIDE_LAUNCHER_SUFFIX: suffix,
      MANYSTRIDE_ICON: icon,
      MANYSTRIDE_OLD_NAMES: JSON.stringify(
        previousNames(readBrand(root), name),
      ),
    },
  );
}
