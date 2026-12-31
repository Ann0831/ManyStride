# ManyStride for Windows

**English** · [繁體中文](README.zh-TW.md)

[ManyStride home](../README.md) · [macOS setup](../macos/README.md)

We haven't yet tested the **Windows x64** version of ManyStride on a Windows PC. The launcher builds a separate runtime in your user profile from the shared ManyStride source. To help test double-click startup and two-way desktop sync, follow the [Windows checklist](#windows-x64-checklist).

## First launch

1. [Download the ZIP](https://github.com/Ann0831/ManyStride/archive/refs/heads/main.zip) and extract it to a local drive, or clone [Ann0831/ManyStride](https://github.com/Ann0831/ManyStride). Keep the launcher alongside the rest of the project.
2. Connect to the internet. The launcher reuses a compatible Node.js installation or downloads [Node.js 24.24.0 with npm](https://nodejs.org/en/blog/release/v24.24.0) for your account. It verifies the archive against the pinned SHA-256 checksum before extraction and installs missing project packages. This normally requires no administrator access.
3. Install the native Windows Codex CLI. In a new terminal, run `codex login status` and use `codex login` if needed. For desktop sharing, also install and sign in to a compatible desktop app.
4. Double-click `ManyStride-Windows.cmd` in the project folder. The first launch downloads the locked dependencies and builds the workspace. Later launches reuse cached files when possible. Keep the console open and press **Ctrl+C** to stop the web server.

The workspace opens in your browser. If it doesn’t, use the URL printed in the console. Press **Ctrl+K** to search.

Double-click `ManyStride-Windows.cmd` in the copy you want to use. The desktop shortcut `ManyStride.lnk` follows that copy even if the previous folder still exists. After moving the folder, open the launcher in its new location once. The launcher uses the Windows desktop location, including OneDrive redirection, and preserves unrelated items. Mock mode leaves the shortcut alone. An existing server keeps running until you stop it.

## Where ManyStride stores files

The Windows launcher installs npm packages and builds the web app under `%LOCALAPPDATA%\ManyStride`. It leaves the downloaded source folder, global npm packages and other projects’ dependencies unchanged.

| What | Default location |
| --- | --- |
| npm packages | `%LOCALAPPDATA%\ManyStride\runtime\<deps>\node_modules` |
| Built web app | `%LOCALAPPDATA%\ManyStride\runtime\<deps>\<build>\dist` |
| Node.js and npm, if downloaded | `%LOCALAPPDATA%\ManyStride\node` |
| Locks, icons and last successful build record | `%LOCALAPPDATA%\ManyStride\cache` |
| Recent startup information | `%LOCALAPPDATA%\ManyStride\logs` |
| Desktop connection token | `%LOCALAPPDATA%\ManyStride\private\desktop.json` **Keep the entire `private` folder confidential.** |
| Optional [startup settings](#runtime-and-recovery) | `%USERPROFILE%\.manystride\config.json` |
| Workspace and preferences | `%USERPROFILE%\.manystride\state\workspace.json` (mock modes use `mock.json` and `research.json`) |
| Running workspace port | `%USERPROFILE%\.manystride\run\workspace.json` |
| Copies of documents, videos and long messages sent as files | `%USERPROFILE%\.codex-manystride\attachments` |
| [Project-specific Skills](../docs/guide.md#storage-and-editing) | `%USERPROFILE%\.manystride\project-specific-skills` with junctions in each selected project’s `.agents\skills` |

Paste `%LOCALAPPDATA%\ManyStride\runtime` into File Explorer’s address bar. The launcher generates the folder names shown as `<deps>` and `<build>`. Builds under the same `<deps>` folder share one copy of the packages.

Codex manages conversation history separately. Its default data folder is `%USERPROFILE%\.codex`, unless you set `CODEX_HOME`. With a custom Codex data folder, ManyStride stores project-specific Skills in `%CODEX_HOME%\.manystride\project-specific-skills`. Workspace preferences and attachments still use the locations above.

When you edit or archive Skills, check the Codex data folder for backups (`manystride-history`), scope records (`manystride-scopes`) and archived Skills (`manystride-archive`).

Older installations may still use `Parallel`, `.parallel` or `.codex-parallel` folders.

<a id="桌面共用"></a>

## Desktop sharing

- **Desktop connected** means ManyStride completed a second client handshake. Send, steer, or stop work from either client. Respond to each approval on one client only.
- **Standalone** uses a separate CLI service. Avoid resuming conversations active in the desktop app. Finish ongoing tasks, select **Switch to shared mode**, then quit the desktop app completely, including its system tray process. ManyStride will attempt to reopen it. Canceling the wait leaves your draft unsent.
- The bridge uses Windows PowerShell and .NET Framework to compile a small CLI wrapper locally. It sets `CODEX_CLI_PATH` only for the desktop process it launches. The desktop app owns the shared service. To return to the usual desktop setup, finish your tasks, quit the app completely, then reopen it from the Start menu.

Desktop sharing requires an app that inherits the launch environment, honors the CLI override, and provides a CLI with authenticated WebSocket support. If app compatibility or organizational policies prevent this, keep using standalone mode. Leave security policies enabled. The link back to the desktop app appears only when ManyStride detects the `codex:` protocol registration.

Use a project folder on a local drive, such as `D:\Research\Model Tests`. ManyStride does not currently support adding projects via UNC network paths. Project-specific skills need a file system that supports directory junctions. ManyStride rejects an existing link that points to an unexpected target.

<a id="環境與還原"></a>

## Runtime and recovery

If setup fails, check your connection and folder permissions. Install [Node.js LTS with npm](https://nodejs.org/en/download/) manually, then reopen the launcher. If you set `MANYSTRIDE_NODE`, check its path or unset it. You can ask ChatGPT or Codex for help after removing personal paths and secrets from the error message.

No configuration file is required. To change ports or executable paths, create `%USERPROFILE%\.manystride\config.json` as UTF-8. All copies of ManyStride under your account share this file. ManyStride ignores settings files in project folders. These are the defaults. Include only the fields you want to change.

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
- `chatgptApp` accepts the desktop installation folder or the full path to `Codex.exe` or `ChatGPT.exe`.
- `codexCli` accepts a path to `codex.exe` such as `"D:\\Tools\\Codex\\codex.exe"`. Double the backslashes in JSON. Standalone mode also accepts the npm installation's `codex.js` or `codex.mjs`.

Use absolute paths. Omit a path or set it to `null` for automatic discovery. Finish active tasks, stop the old server, restart ManyStride and open the URL it prints. Changing ports keeps your workspace and preferences. Allow desktop notifications at the new address if needed.

To override Node.js discovery, set `MANYSTRIDE_NODE` to the absolute path of the executable. Use `CODEX_HOME` to select an existing Codex data directory.

Before updating, let tasks finish and stop the web server. If installation, adaptation, or bundling fails, run `"ManyStride-Windows.cmd" --previous` to use the last successful build. If that build reports `fallbackPorts` as an unknown setting, temporarily remove that field from `config.json`.

## Development and testing

For development tests, install Node.js with npm on your PATH and run `npm ci --ignore-scripts` at the repository root. The launcher installs its own dependencies. [The adapter](build/adapt.mjs) stops the build if the expected source patterns or match counts change.

```bat
node --test windows/tests/port.test.mjs
node windows/tests/ui.mjs
node windows/tests/bridge.mjs
node windows/tests/native.mjs
```

- **Port tests** use temporary directories to check the build, paths, file access boundaries, skills, ports, and mock servers.
- **UI tests** require Chrome and run shared feature tests against the Windows build.
- **Bridge tests** use a native Codex CLI, an isolated `CODEX_HOME`, and a local mock model. They cover two conversations, authentication failures, approvals, attachments, steering, and interruption. Windows compiles and runs the wrapper. Other platforms exercise only the Node.js bridge.
- **Native checks** require Windows. Start `ManyStride-Windows.cmd` and keep desktop sharing connected. The test checks the CLI, desktop registration, shortcut, and an additional client without sending a chat message.

<a id="windows-11-x64-人工驗收"></a>
<a id="windows-11-x64-checklist"></a>

### Windows x64 checklist

- [ ] Launch as a standard user with a non-ASCII username and a project path containing spaces and special characters. Check both local and OneDrive desktops.
- [ ] Double-click twice and confirm that only one server starts. Check other modes and occupied ports remain untouched.
- [ ] Run two projects in parallel. Alternate sending, steering, approving, rejecting, and stopping between the browser and the desktop app. Confirm each decision clears on both clients.
- [ ] Choose a folder, return to a desktop conversation, and open HTML, PPTX, images, video, text, and Markdown. Check that cross-project access is rejected.
- [ ] Create, scope, edit, and restore skills. Check visibility from another project.
- [ ] Stop ManyStride and verify that unrelated CLI and desktop work continues.
