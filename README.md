# ManyStride

**Run Codex tasks across multiple projects in parallel, all in one browser.**

Monitor tasks on one screen, manage all approvals in one place, and get notified when tasks finish or require your input.

**English** · [繁體中文](README.zh-TW.md)

**Demo (1:06)** · Turn on sound to hear notifications for pending requests and completed tasks.

https://github.com/user-attachments/assets/82e504e8-9f70-4dec-8e79-bfd7fbc99794

## Quick start

Already signed in to Codex? You're ready to go.

1. **Clone the repository** or [download the ZIP](https://github.com/Ann0831/ManyStride/archive/refs/heads/main.zip) and extract it.

   ```bash
   git clone https://github.com/Ann0831/ManyStride.git
   ```

2. **Double-click the launcher** for your platform in the project folder. Keep the terminal window open.

   | Platform | Double-click |
   | --- | --- |
   | macOS | `ManyStride-macOS.command` |
   | Windows x64 | `ManyStride-Windows.cmd` |

3. When your browser opens, click **New chat**, choose a project folder, and send your first task.

ManyStride creates a **desktop shortcut** on first launch. Next time, double-click it to start ManyStride. If it’s missing, use the launcher in the project folder.

Already have Codex conversations? Click **Choose projects** to add existing projects to your workspace.

The first launch needs an internet connection. ManyStride automatically sets up Node.js and installs dependencies in its own folder. It leaves your existing Node.js installation, system PATH, global npm packages, and other projects’ dependencies unchanged.

- **macOS** — Sign in to a compatible ChatGPT desktop app with Codex, or run `codex login` in Codex CLI.
- **Windows x64** — Install the native Codex CLI and run `codex login`. This version is experimental and untested on Windows hardware.

[macOS setup](macos/README.md) · [Windows setup](windows/README.md) · [User guide](docs/guide.md)

## Features

- Track running tasks across projects in one workspace.
- Read and reply to conversations side by side.
- Review approval requests from all projects in one place.
- Get notified when Codex needs input or finishes a task.
- Assign different Skills to each project.
- Sync Codex conversations and task progress between ManyStride and the ChatGPT desktop app.

[Development and testing](docs/guide.md#development) · [Report an issue](https://github.com/Ann0831/ManyStride/issues)
