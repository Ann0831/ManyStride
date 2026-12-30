# ManyStride mock workspaces

Double-click `ManyStride-Mock-macOS.command` on macOS or `ManyStride-Mock-Windows.cmd` on Windows in this folder to open the [mock workspace](http://127.0.0.1:4388/). You can also run `npm run mock` from the repository root after installing development dependencies. It uses the same interface as the live workspace. The mock backend simulates replies and approvals without connecting to Codex, executing commands, or accessing your projects.

The links in this guide use the default ports. To change them, set `mockPort` or `researchPort` in the optional [macOS](../../macos/README.md#paths-and-ports) or [Windows](../../windows/README.md#runtime-and-recovery) settings file, restart the mock server and use the URL it prints.

## Run two tasks side by side

The sample projects use Traditional Chinese names. Copy the prompts below to trigger the scripted responses.

1. Open **山徑日記 → 步道路線卡片** (trail route card). Send `幫我改成夜間模式，加上月亮和星空。` to request a night view with a moon and stars.
2. Select **Split view**. In **週末風速趨勢** (weekend wind speeds), send `比較週末兩天的風速，列出平均值。` to compare the daily averages.
3. After about ten seconds, the trail task asks for permission to run a visual check. Select **Approve once**, expand the conversation, and open the new image. Rejecting or stopping the task keeps the original image.

Tabs connected to the same mock server share simulated tasks and conversations. The regular and research demos save workspace order and preferences separately in `~/.manystride/state/mock.json` and `~/.manystride/state/research.json`. Restarting the demo resets sample tasks, chats and per-chat settings. The live workspace uses its own file.

## Run eight research projects

The [research demo](http://127.0.0.1:4389/) starts with six tasks running across eight projects and twenty conversations. On macOS, run `npm ci --include=dev` and then `npm run mock:research` from the repository root. On Windows, run `"scripts\mock\ManyStride-Mock-Windows.cmd" --research` in Command Prompt from the repository root.

Start the other two tasks to see all eight projects running at once.

1. In **凝態物理研究 → 石墨烯的狄拉克錐** (graphene), send `Set Δ to 40 meV. Plot the 3D bands and label the gap.`
2. In **LLM Fine-tuning → LoRA 微調與模型評估**, send `Compare rank 16 and 32 using validation loss and Micro-F1. Choose the best checkpoint.`
3. Return to the workspace and select **Approve once**. Open the completed conversations to inspect the plots. All results are simulated, with no GPU usage.
