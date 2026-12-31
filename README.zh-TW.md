# ManyStride

**在同一個瀏覽器裡，讓 Codex 同時執行多個專案的任務。**

在同一個畫面監控任務、集中處理所有批准請求，並在任務完成或需要你回應時收到通知。

[English](README.md) · **繁體中文**

**示範影片（1 分 06 秒）** · 開啟聲音，聽聽待處理請求與工作完成時的不同提示音。

https://github.com/user-attachments/assets/82e504e8-9f70-4dec-8e79-bfd7fbc99794

## 快速開始

已經登入 Codex？只要三步就能開始。

1. **用 Git 複製專案**，或[下載 ZIP](https://github.com/Ann0831/ManyStride/archive/refs/heads/main.zip) 並解壓縮。

   ```bash
   git clone https://github.com/Ann0831/ManyStride.git
   ```

2. 在專案資料夾內**雙擊對應的啟動檔**，使用期間請保持終端機視窗開啟。

   | 作業系統 | 雙擊啟動 |
   | --- | --- |
   | macOS | `ManyStride-macOS.command` |
   | Windows x64 | `ManyStride-Windows.cmd` |

3. 瀏覽器自動開啟後，點 **New chat（新增對話）**，選擇專案資料夾，送出第一個任務。

首次啟動時，ManyStride 會自動建立**桌面捷徑**，下次直接雙擊捷徑就能開啟。若沒有看到捷徑，仍可使用專案資料夾裡的啟動檔。

已經有 Codex 對話？點「Choose projects（選擇專案）」將既有專案加入工作區。

首次啟動請連上網路。ManyStride 會自動準備 Node.js，並將所需套件安裝在自己的資料夾內。這不會變更原有的 Node.js、系統 PATH、全域 npm 套件或其他專案的相依套件。

- **macOS** 可登入內含 Codex 的相容 ChatGPT 桌面版，或使用 Codex CLI 執行 `codex login`。
- **Windows x64** 請安裝原生 Codex CLI 並執行 `codex login`。Windows 版為實驗版本，尚未經過實機測試。

[macOS 安裝指南](macos/README.zh-TW.md) · [Windows 安裝指南](windows/README.zh-TW.md) · [使用指南](docs/guide.zh-TW.md) · [完整操作手冊](docs/parallel-features.zh-TW.md)

## 主要功能

- 在同一個工作區追蹤多個專案的任務進度。
- 並排閱讀和回覆多個對話。
- 集中處理各專案的批准請求。
- 在 Codex 需要你回應或完成任務時收到通知。
- 為不同專案指派各自的 Skills。
- 與 ChatGPT 桌面版雙向同步 Codex 對話與任務進度。

[開發與測試](docs/guide.zh-TW.md#開發與測試) · [回報問題](https://github.com/Ann0831/ManyStride/issues)
