# ManyStride for macOS

**English** · [繁體中文](README.zh-TW.md)

[ManyStride home](../README.md) · [Windows setup](../windows/README.md)

## First launch

1. [Download the ZIP](https://github.com/Ann0831/ManyStride/archive/refs/heads/main.zip) and extract it to a local drive, or clone [Ann0831/ManyStride](https://github.com/Ann0831/ManyStride). Keep the launcher alongside the rest of the project.
2. Sign in to a compatible ChatGPT desktop app with Codex, or install Codex CLI and run `codex login`.
3. In Finder, open the extracted folder and double-click `ManyStride-macOS.command`. Connect to the internet for the first launch.

The launcher reuses a compatible Node.js installation or downloads [Node.js 24.24.0 with npm](https://nodejs.org/en/blog/release/v24.24.0) for your account. It verifies the archive against the pinned SHA-256 checksum before extraction and installs missing project packages. This normally requires no administrator access.

Keep Terminal open while using ManyStride. If the browser does not open, use the URL printed in Terminal. Launching again reuses the running service. Press **Control+C** in the original terminal to stop the web server.

## Where ManyStride stores files

The launcher installs npm packages in the ManyStride folder you cloned or extracted. It leaves global npm packages and other projects’ dependencies unchanged. The folder must be writable.

| What | Default location |
| --- | --- |
| npm packages and built web app | `node_modules/` and `dist/` next to `ManyStride-macOS.command` |
| Node.js and npm, if downloaded | `~/Library/Application Support/ManyStride/node/` |
| Desktop shortcut records | `~/Library/Application Support/ManyStride/shortcuts/` |
| Optional [startup settings](#paths-and-ports) | `~/.manystride/config.json` |
| Workspace and preferences | `~/.manystride/state/workspace.json` (mock modes use `mock.json` and `research.json`) |
| Running workspace port | `~/.manystride/run/workspace.json` |
| Desktop connection socket | `~/.codex-manystride/desktop.sock` |
| Copies of documents, videos and long messages sent as files | `~/.codex-manystride/attachments/` |
| [Project-specific Skills](../docs/guide.md#storage-and-editing) | `~/.manystride/project-specific-skills/` with links in each selected project's `.agents/skills/` |

In Finder, press **Command+Shift+G** and paste a folder path. `~` means your home folder.

Codex manages conversation history separately. Its default data folder is `~/.codex/`, unless you set `CODEX_HOME`. With a custom Codex data folder, ManyStride stores project-specific Skills in `$CODEX_HOME/.manystride/project-specific-skills/`. Workspace preferences and attachments still use the locations above.

When you edit or archive Skills, check the Codex data folder for backups (`manystride-history`), scope records (`manystride-scopes`) and archived Skills (`manystride-archive`).

Older installations may still use `Parallel`, `.parallel` or `.codex-parallel` folders.

## Desktop shortcut

Double-click `ManyStride-macOS.command` in the copy you want to use. The desktop shortcut `ManyStride.command` follows that copy, even if the previous folder still exists. After moving a folder, open the launcher at its new location once. An existing server keeps running until you stop it.

The launcher keeps a local record of the shortcut under `~/Library/Application Support/ManyStride/shortcuts/`. It leaves unrelated desktop items alone and recreates a missing shortcut on the next regular launch. Denying desktop access does not block startup. Mock mode and `npm start` leave the shortcut alone.

<a id="共用桌面服務"></a>

## Desktop sharing

Desktop sharing is experimental and requires a compatible ChatGPT desktop app with its bundled CLI. A separate Codex CLI installation supports standalone mode.

1. Launch `ManyStride-macOS.command` and check the lower-left corner. **Desktop connected** means ManyStride and the desktop app are using the same service.
2. If the indicator shows **Standalone**, select **Switch to shared mode**. Wait for active work to finish, quit ChatGPT completely with **⌘Q**, then let ManyStride reopen it. ManyStride waits up to ten minutes and makes one relaunch attempt. You can cancel without sending the draft.
3. Add projects with **Choose projects** or **+**. Open a project card and select a conversation. **Synced** indicates the shared service has the conversation. Use **↗** to return to the desktop app.
4. Send, steer, or stop from either client. Answer each approval or structured question only once. Handle desktop-only requests in the desktop app. In standalone mode, avoid resuming a conversation that is active on the desktop.
5. To return to the regular desktop setup, finish active tasks, quit ChatGPT, then reopen it from Applications. The desktop app owns the shared service, so quitting during a turn can interrupt it.

The launcher passes `CODEX_CLI_PATH` to the desktop process it starts. It leaves global settings, login data, and the installed app unchanged. The bridge uses a private socket at `~/.codex-manystride/desktop.sock`.

## Troubleshooting

If setup fails, check your connection and folder permissions. Install [Node.js LTS with npm](https://nodejs.org/en/download/) manually, then reopen the launcher. If you set `MANYSTRIDE_NODE`, check its path or unset it. You can ask ChatGPT or Codex for help after removing personal paths and secrets from the error message.

- **Node.js or npm is missing.** Open a new terminal and run `node -v` and `npm -v`. If Node works there but Finder cannot find it, set `MANYSTRIDE_NODE` as described below.
- **The extracted launcher lacks the executable bit.** After checking the download source and file contents, run `zsh "./ManyStride-macOS.command"` from the repository root.
- **The workspace stays in standalone mode.** Check that the desktop app includes Codex and that you are signed in. Finish active tasks before switching modes. Compatibility can change after a desktop update.
- **An old server is still running.** Save drafts and wait for work to finish. Stop the old server with **Control+C** in its terminal before launching the updated copy.

<a id="macos-安裝位置與連接埠"></a>

## Paths and ports

The launcher looks for Node.js on `PATH` and in common Homebrew, official installer, Volta, and nvm locations. It does not change your shell profile.

No configuration file is required. To change ports or executable paths, create `~/.manystride/config.json` as UTF-8. All copies of ManyStride under your account share this file. ManyStride ignores settings files in project folders. These are the defaults. Include only the fields you want to change.

```json
{
  "port": 4387,
  "fallbackPorts": [4390, 4391, 4392],
  "mockPort": 4388,
  "researchPort": 4389,
  "chatgptApp": null,
  "codexCli": null
}
```

- `port`, `mockPort`, and `researchPort` control the live workspace, regular mock, and research mock respectively. Use distinct integers from 1 to 65535. To try `5390` first, the entire file can be `{"port": 5390}`.
- If `port` is unavailable, ManyStride tries `fallbackPorts` in order, skipping duplicates and both mock ports. Use integers from 1 to 65535. A custom list replaces the defaults. For example, `{"fallbackPorts": [5391, 5392]}` tries only those two alternatives.
- If no listed port is available, the operating system assigns one. Use `{"fallbackPorts": []}` to go straight to this step when `port` is busy. ManyStride leaves `config.json` unchanged and reuses a running workspace until you stop it.
- `chatgptApp` accepts a full path such as `"/Users/alex/Apps/ChatGPT.app"`. By default ManyStride checks the system and user Applications folders, then asks macOS for registered locations.
- `codexCli` selects the executable for standalone mode. By default ManyStride looks for `codex` on `PATH`, then uses the CLI bundled with ChatGPT.

Use absolute paths. Omit a path or set it to `null` for automatic discovery. Finish active tasks, stop the old server, restart ManyStride and open the URL it prints. Changing ports keeps your workspace and preferences. Allow desktop notifications at the new address if needed.

To override Node.js discovery, set `MANYSTRIDE_NODE` to the absolute path of the executable. Use `CODEX_HOME` to select an existing Codex data directory.
