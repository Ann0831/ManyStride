# ManyStride

**English** · [繁體中文](README.zh-TW.md)

Run Codex tasks across multiple projects in parallel from one local browser workspace. Watch conversations side by side, handle approvals in one place, and assign skills to each project.

**[Quick start](#quick-start) · [macOS setup](macos/README.md) · [Windows setup](windows/README.md) · [Development](#development)**

**[▶ Watch the full demo with sound (1:06)](#full-demo)**

[![11.7-second preview of eight active projects, approvals, live progress, task completion notifications, and project-specific skills](docs/media/manystride-preview.gif)](#full-demo)

## Quick start

1. [Download the ZIP](https://github.com/Ann0831/ManyStride/archive/refs/heads/main.zip) and extract the entire folder, or clone [Ann0831/ManyStride](https://github.com/Ann0831/ManyStride).
2. Sign in to Codex using the option for your platform below.
3. Double-click the file in the project folder. Keep the terminal window open while you use ManyStride.

| Platform | Sign in | Double-click |
| --- | --- | --- |
| [macOS](macos/README.md) | Sign in to a compatible ChatGPT desktop app with Codex, or install Codex CLI and run `codex login` | `ManyStride-macOS.command` |
| [Windows x64](windows/README.md) | Install the native Windows Codex CLI and run `codex login` | `ManyStride-Windows.cmd` |

> We've tested ManyStride on **macOS**. We haven't yet tested the **Windows x64** version on a Windows PC. To help test double-click startup and two-way desktop sync, follow the [Windows checklist](windows/README.md#windows-x64-checklist).

Found a bug on either platform? Please report it in [GitHub Issues](https://github.com/Ann0831/ManyStride/issues) with your OS version and steps to reproduce it. You can also ask Codex to help diagnose and fix the problem locally. Pull requests are welcome!

To customize ports or app paths, use the optional settings file on [macOS](macos/README.md#paths-and-ports) or [Windows](windows/README.md#runtime-and-recovery).

The desktop shortcut follows the last regular launcher you opened, even if you keep several copies. After moving the folder, open the launcher in its new location once. Mock launches leave the shortcut alone. If a server is already running, the launcher reuses it. To switch the running version, finish your tasks, stop the old server and open the shortcut again.

The first launch needs an internet connection. The launcher reuses a compatible Node.js installation or downloads [Node.js 24.24.0 with npm](https://nodejs.org/en/blog/release/v24.24.0) for your account. It verifies the archive against the pinned SHA-256 checksum before extraction and installs missing project packages. This normally requires no administrator access.

The launcher opens the workspace in your browser. If it doesn't open, use **the URL printed in the terminal**. ManyStride tries your preferred port (default `4387`), then the ports in `fallbackPorts` (default `[4390, 4391, 4392]`). If all are busy, the operating system picks a free port. ManyStride skips both mock ports and keeps your settings unchanged.

See [desktop sharing](#desktop-sharing) before working on the same conversation in both apps. Press **Ctrl+C** in the terminal to stop the web server.

## Full Demo

Turn on sound to hear the difference between a pending request and a completed task.

<video controls playsinline preload="none" width="960" src="docs/media/manystride-demo.mp4"></video>

[Watch the silent version (GIF, 47.9 MB)](docs/media/parallel-demo.gif?raw=true)

## Working with projects

- **Add a project.** Select **Choose projects** or use the **+** beside a project. Each folder gets one card, identified by its full path. Removing a card leaves conversations and tasks intact.
- **Reorder projects.** Drag a card by the four-way arrow in its upper left corner. Other cards slide aside to show where it will land. You can also focus the handle and use the arrow keys. The workspace remembers the order on this computer. Split view follows the same project order.
- **Check progress.** Each project card follows its most recently updated running conversation. It shows the current step, tool activity, and streaming reply. When the project is idle, the card shows the latest conversation’s reply and status. Open a project to see all unarchived conversations, most recently updated first.
- **Start a conversation.** Select **Choose folder**, enter a path, or select an existing project. New conversations inside a project default to its folder. Use **Create and send** or **Open blank chat**. A blank chat becomes a Codex conversation when you send the first message.
- **Follow a run.** Watch progress updates, searches, file reads, image checks, edits, tool calls, and any plan steps Codex provides. When a turn ends, expand **Activity** to inspect commands, output, and file diffs.
- **Switch views.** Split view opens running conversations and those waiting for input. For projects with neither, it opens the latest conversation. Middle-click a project or conversation to open a new tab and keep the current draft.
- **Return to a conversation.** The URL tracks navigation, so browser history and reload take you back to the same project or conversation. Reloading or closing a tab discards unsent drafts and attachments.

Press **Enter** to send or **Shift+Enter** for a new line. Avoid simultaneous edits to the same file from different conversations.

## Desktop sharing

ManyStride is an independent project. Its integration with the desktop app is experimental. Check the connection indicator in the lower-left corner before working on an existing conversation.

- **Desktop connected** means both clients share the same service. You can send, steer, or stop work from either client. Respond to each request on one client only.
- **Standalone** means ManyStride runs its own CLI service. Avoid resuming a conversation that is active in the desktop app.

<a id="macos-安裝位置與連接埠"></a>

See [macOS desktop sharing](macos/README.md#desktop-sharing), [macOS paths and ports](macos/README.md#paths-and-ports), or [Windows desktop sharing](windows/README.md#desktop-sharing) for setup and recovery.

## Approvals and notifications

New approvals and structured Codex questions open **Pending requests** over the current view. Press **Esc** or **×** to defer a request and reopen it from the sidebar. The panel closes when the last request is resolved.

- Required questions wait for your answers. Closing the panel leaves the request pending.
- Optional questions let the agent continue. **Skip** leaves the question unanswered. A reply is sent to the active turn while it is still running. Ordinary questions in chat text never trigger this panel.
- With sound alerts on, each new batch of approvals or questions plays one alert, including questions you can skip. These alerts take precedence over completion notices.
- When another conversation finishes, a seven-second notice identifies the project and conversation. Select **Open** to go there or **×** to dismiss all completion notices. Subagent notices identify the parent conversation and open it.
- With sound enabled, two soft, high notes signal a subagent finishing. Three descending notes signal the main agent finishing.
- The conversation you are viewing in the foreground finishes silently. In split view, this applies to the last conversation you interacted with.

Sound is on by default in the workspace. Interact with the page once after opening or reloading it so the browser can play audio. Desktop notifications require browser permission. They omit conversation content. Background tab suspension and operating system focus settings can delay alerts.

## Plan mode

Enable **Plan mode** next to the reasoning control when starting a conversation or composing a message. Discuss the plan, then turn Plan mode off and ask Codex to implement it. Changes during a run apply to the next turn.

Each conversation has its own setting. Plan mode uses the existing sandbox and approval rules and requires a compatible Codex service.

## Long-running conversations

Use **Regular** or **Long-running** to organize conversations. Filters only affect which cards you see. ManyStride saves each category on this computer. Changing a category leaves permissions, notifications, and Persistent Mode unchanged.

### Instructions

Select **Manage instructions** on a long-running conversation to open `/#/sessions/<id>/principles` in a new tab. Define the goal, acceptance criteria, limits, permissions, resources, iteration strategy, and stopping conditions. You can prepare these before sending the first message.

By default, saved instructions stay on this computer. Enable the option to include them on new turns and save. A green dot indicates that ManyStride will append the instructions to each new turn in that long-running conversation. They become part of the history. Steering messages, desktop messages, and regular conversations are unaffected.

Instructions guide the agent. They cannot grant permissions, enforce a budget, or activate Persistent Mode.

### Persistent Mode reminders

Keep a ManyStride tab open. Every ten minutes while Persistent Mode is active, ManyStride lists the relevant projects, conversations, and available quota information. Open a conversation from the reminder or dismiss it without stopping the work.

Shared mode checks conversations loaded by the same desktop service, including projects outside the workspace. ManyStride uses the reported reasoning effort and run status to identify active sessions. This is an estimate. It does not meter tokens or stop work automatically. Tabs in the same browser share the reminder schedule. Closing all tabs, losing the connection, or putting the browser to sleep can interrupt reminders.

## Skills

Open **Skills** in the sidebar to browse the skills returned by `skills/list`. Use **Sync Codex** to refresh the list, or filter by name, source, and scope. Personal skills created in ManyStride and Codex use the same controls.

Only mock workspaces start with sample writing templates. Your saved skills and assignments stay in place.

### Scope and assignment

- **All projects** makes a skill available wherever Codex can discover and enable it.
- **Selected projects only** lets you add projects by name or path with **+** and remove them with **×**. Save to apply the scope to existing and future conversations. Codex can also discover repository skills in parent directories.
- **Always use in every chat** explicitly invokes the skill on each new turn sent from ManyStride for that project. You can also select **Project skills** on the project page and choose **Apply to entire project**.
- Automatic invocation uses Codex's native `allow_implicit_invocation` setting. When enabled, Codex decides whether a skill fits the task. ManyStride leaves the skill catalog out of your message text.
- **Use the description for automatic selection** lets Codex consider this skill's description at the start of new ManyStride chats. Enable automatic invocation first, check the option and save the skill. This preference is off by default and saved per skill on this computer. ManyStride skips pinned skills and descriptions already included by Codex.

The **Project skills** list inside a conversation shows only skills scoped to that project with automatic or explicit invocation. Global skills stay out of this view, even if assigned. Open a skill to inspect it. The list shows eight at a time, newest first.

Assignments follow the current Codex data directory across browsers and ports. At the start of each turn, ManyStride checks the working directory and passes assigned skills through `turn/start` using `$name` and a `type: "skill"` item. If a required skill is missing, disabled, or out of scope, ManyStride keeps your draft and stops the send. Other skills remain available under Codex's rules. Desktop messages and steering an active turn bypass these assignments.

### Storage and editing

- **Personal skills** normally live under `$CODEX_HOME/skills/`. Limiting one to selected projects moves its folder to `~/.manystride/project-specific-skills/`, or `$CODEX_HOME/.manystride/project-specific-skills/` for a custom Codex home. Each project links to that folder under `.agents/skills/` through a symlink on macOS or a junction on Windows. Keep personal links out of Git. Scope controls discovery. File permissions apply separately.
- **Removing a project** removes its managed link. Restoring global scope moves the skill back. ManyStride records the original location and project list in `$CODEX_HOME/manystride-scopes/`. Existing repository, built-in, and plugin skills stay in their original locations.
- **Creating a skill** requires a name and instructions. The optional **When to use** field sets `description` and defaults to the name. ManyStride keeps Chinese characters, lowercases English letters and converts spaces to hyphens. To call a Chinese skill in ManyStride, start a new message with `$論文摘要` followed by a space or newline.
- **Editing** changes the underlying `SKILL.md` for everyone using that file. To rename a personal skill created in ManyStride, edit the YAML `name` directly. This keeps its display name, directory, assignments and history. Automatic invocation settings live in `agents/openai.yaml`.
- **Built-in and plugin skills** can be edited when Codex lists them and their files are writable in the supported system or plugin cache directories. Updates can overwrite these edits. ManyStride protects read-only files and unverified paths.
- **History** stores previous instructions under `$CODEX_HOME/manystride-history/`. Restore a version as a draft, review it, then save. History excludes scripts, attachments, and assignments. Archiving a personal skill moves its folder to `$CODEX_HOME/manystride-archive/` and removes assignments.

Keep credentials out of skill instructions. If a file changes externally while you edit, copy your draft before syncing.

## Files, images, and math

| Content | What you can do |
| --- | --- |
| Markdown and text | Read UTF-8 files up to 2 MiB. Markdown supports headings, tables, formulas, code, and relative images in the same project. |
| Presentations | Open a referenced project PPTX in the default presentation app on the computer running ManyStride. |
| Math | Use `\(x^2\)` or `$x^2$` inline and `\[...\]` or `$$...$$` for display equations. Local KaTeX rendering leaves code blocks intact. |
| Attachments | Paste, drop, or select one PNG, JPEG, or WebP image per message, up to 6 MB. You can send an image on its own. |
| Image previews | Enlarge project PNG, JPEG, WebP, GIF, or static SVG files. Local attachment previews require the original file and support up to 12 MB. Remote images are never fetched automatically. |
| Video | Play or download referenced project MP4, WebM, and MOV files. Playback depends on browser codec support. Videos do not autoplay. |

Generated images need image data or a readable file. An ID alone is insufficient. Temporary raster images can appear when Codex viewed or generated them in the same turn and linked the absolute path. Save anything you want to keep in the project.

## Update notifications

Open **Notifications** above **Settings** in the sidebar. An **!** appears when the `VERSION` file on GitHub’s `main` branch has a higher major version, or a higher minor version within the same major. For example, `0.0.1 → 0.1.0` triggers a notice. Patch releases such as `0.1.0 → 0.1.1` do not. Opening the notice clears the badge for that major and minor across browsers and ports under the same OS account.

ManyStride reads the local `VERSION` when the server starts. When you open the workspace, it checks the [public version file](https://raw.githubusercontent.com/Ann0831/ManyStride/main/VERSION) over HTTPS. It checks again about every 15 minutes while the tab is visible. This works with ZIP downloads and Git checkouts without GitHub credentials. The check sends no workspace data and never installs updates. If the file is missing, invalid or unreachable, you can keep working and see the status in **Notifications**.

## Settings

Open **Settings** below **Usage remaining** in the sidebar. Changes apply immediately. ManyStride saves the workspace, card order, language, font size, sound, desktop notification preference and update read status in `~/.manystride/state/workspace.json` (`%USERPROFILE%\.manystride\state\workspace.json` on Windows). Browsers and ports share these settings under the same OS account. Each browser still needs permission to display notifications for the current address.

ManyStride creates the file automatically and leaves the optional startup file `~/.manystride/config.json` alone. Skill templates, pins, description preferences, chat categories and saved instructions are grouped by `CODEX_HOME`. Unsent messages, attachments and next-turn choices stay in the tab. The two demo modes use `mock.json` and `research.json` in the same state folder. They retain preferences and project order across restarts. Simulated conversations and their per-chat settings reset on restart.

- **Language** defaults to English. Choose Traditional Chinese, Simplified Chinese, Japanese, Korean, Spanish, French, German, Brazilian Portuguese, or follow the browser's language preferences. Switching languages preserves drafts and leaves project names and conversation content unchanged.
- **Font size** scales the whole interface from 80% to 150% in 5% steps.
- Under **Notifications**, adjust desktop alerts and sounds. You can preview the sound and change the same settings in **Pending requests**.

## Runtime and permissions

- The web server listens on `127.0.0.1` without a separate login. Keep it on your own computer and avoid port forwarding. Model requests still go through Codex.
- Loaded conversations keep their existing permissions. New or previously unloaded conversations use `workspace-write` and `on-request`, so edits inside a project may run without a prompt.
- `npm start` prefers a shared connection and falls back to standalone mode. To require desktop sharing, finish your tasks, stop the existing server and run `node backend/server.js --shared`.

## Development

Use Node.js 22.12 or later with npm on your `PATH`. Run these commands from the project root.

```sh
npm ci --include=dev
npm run build
npm run mock
```

Try the [mock workspaces](scripts/mock/USAGE.md) to explore the interface with sample data. For continuous builds, run `npm run build:watch` in another terminal. Save drafts before refreshing the page.

| Command | What it checks |
| --- | --- |
| `npm run test:mock` | Mock tasks and approvals |
| `npm test` | Workspace UI in a temporary Chrome profile |
| `npm run test:all` | The full suite in `tests/`, including browser and launcher tests |

Run the full suite on macOS with Chrome installed. On Windows, the launcher builds a separate runtime under `%LOCALAPPDATA%\ManyStride`. See [Windows development and testing](windows/README.md#development-and-testing).

The [full user manual](docs/parallel-features.zh-TW.md) is available in Traditional Chinese.
