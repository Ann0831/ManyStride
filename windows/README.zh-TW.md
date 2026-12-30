# ManyStride for Windows

[English](README.md) · **繁體中文**

[回到 ManyStride 首頁](../README.zh-TW.md) · [Mac 使用指南](../macos/README.zh-TW.md) · [操作手冊](../docs/parallel-features.zh-TW.md)

**Windows x64 版**尚未經過實機測試。Windows 啟動器只讀取專案，使用同一份 ManyStride 原始碼在目前使用者的本機目錄建置。想協助測試雙擊啟動與桌面雙向同步，可參考 [Windows 驗收清單](#windows-x64-人工驗收)。

## 第一次使用

1. [下載 ZIP](https://github.com/Ann0831/ManyStride/archive/refs/heads/main.zip) 並解壓縮到本機，或用 Git 複製 [Ann0831/ManyStride](https://github.com/Ann0831/ManyStride)。請保留啟動檔與其他專案檔案的相對位置。
2. 首次啟動請連上網路。啟動器會優先沿用相容的 Node.js。若缺少可用的執行環境，會下載含 npm 的 [Node.js 24.24.0](https://nodejs.org/en/blog/release/v24.24.0)，核對 SHA-256 後解壓縮到使用者資料夾，再自動安裝必要套件。通常無須管理員權限。
3. 安裝 Windows 原生 Codex CLI，在新開的終端機確認 `codex login status`。要登入時執行 `codex login`。想要桌面共用時也需安裝並登入支援的官方桌面版。
4. 雙擊專案根目錄的 `ManyStride-Windows.cmd`。第一次需要網路下載鎖定版本的套件，後續可直接使用快取。瀏覽器會自動開啟工作區。若沒有開啟，請使用主控台顯示的網址。請保留主控台，按 Ctrl+C 停止網頁服務。再次雙擊會沿用正在執行的服務。
5. 在想用的那份專案裡雙擊 `ManyStride-Windows.cmd`，桌面捷徑 `ManyStride.lnk` 就會指向它，即使舊資料夾還在也能切換。搬移資料夾後，請從新位置開啟一次。啟動器採用 Windows 回報的桌面位置，支援 OneDrive 重新導向，並保留其他同名項目。Mock 模式不會改動捷徑。

可用 Ctrl+K 搜尋。對話、規劃模式、持續模式、Skills、批准、通知與畫面設定見[操作手冊](../docs/parallel-features.zh-TW.md)。

## 桌面共用

- **已連接桌面服務**表示 ManyStride 已完成第二個用戶端的握手。兩端可以在同一個回合接續、追加或停止工作。請只在一端回應每一筆批准。
- **獨立模式**直接使用 CLI，無法同步另一個服務的即時任務。避免同時接續桌面正在使用的對話。待任務結束，選「切換共用模式」，再完整退出桌面版，包括系統匣中的程序。ManyStride 會嘗試重新啟動桌面版。可取消等待，草稿不會自動送出。
- 桌面整合會在本機以 Windows PowerShell 和 .NET Framework 編譯小型命令列包裝器。只對新啟動的桌面程序提供 `CODEX_CLI_PATH`。不修改全域環境或原生應用程式。桌面端擁有共用服務，停止網頁後台不會關閉它。要恢復平常的桌面版，完成工作後完整退出桌面程序，再從開始功能表開啟。
- 桌面版必須允許繼承啟動環境、使用 CLI 覆寫路徑，且其 CLI 必須提供帶驗證的 WebSocket。若組織政策禁止編譯、應用程式啟動限制或桌面版不支援，保留獨立模式。不要為了啟動而停用安全政策。未偵測到 codex: 通訊協定註冊時隱藏返回桌面連結。
- 選擇本機磁碟機上的專案，例如 `D:\研究\模型 測試`。專案限定 Skills 使用目錄交接點（junction），需要檔案系統支援。既有連結指向不符時，系統會拒絕變更。網路分享 UNC 路徑不在本版新增專案支援範圍內。

## 環境與還原

專用版本放在 `%LOCALAPPDATA%\ManyStride\node`。若自動安裝失敗，請檢查網路與資料夾權限，手動安裝[含 npm 的 Node.js LTS](https://nodejs.org/en/download/) 後重新雙擊。若曾指定 `MANYSTRIDE_NODE`，請檢查路徑或取消設定。也可移除錯誤訊息中的個人路徑與金鑰後，向 GPT 或 Codex 求助。

一般使用者無須建立設定檔。想改連接埠或指定程式位置時，請自行建立 `%USERPROFILE%\.manystride\config.json`（UTF-8）。同一帳號下的各份 ManyStride 共用這一份設定，專案資料夾裡的同名檔案不生效。下方是預設值，只需填寫要改的欄位。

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

- `port`、`mockPort`、`researchPort` 分別用於正式版、一般 Mock 和研究 Mock。請選擇 1 到 65535 之間互不相同的整數。例如，若希望正式版優先使用 `5390`，整份檔案可寫成 `{"port": 5390}`。
- 若 `port` 無法使用，正式版會依序嘗試 `fallbackPorts`，跳過重複項目和兩個 Mock 的連接埠。請填入 1 到 65535 之間的整數。自訂清單會取代預設清單，例如 `{"fallbackPorts": [5391, 5392]}` 只會依序試這兩個備用埠。
- 若清單中的連接埠都無法使用，會由作業系統分配。設為 `{"fallbackPorts": []}`，首選埠被占用時就會直接由系統分配。ManyStride 會保留原本的 `config.json`，服務停止前再次啟動仍會沿用原網址。
- `chatgptApp` 可指定桌面版的安裝資料夾，或 `Codex.exe`、`ChatGPT.exe` 的完整路徑。
- `codexCli` 可指定 `codex.exe`，例如 `"D:\\Tools\\Codex\\codex.exe"`。JSON 裡的反斜線要寫兩次。獨立模式也接受 npm 安裝的 `codex.js` 或 `codex.mjs`。

路徑請用絕對路徑。省略路徑或填 `null` 會自動偵測。等任務完成後停止舊服務，再重新啟動並開啟終端機顯示的網址。換埠後會沿用本機工作區和偏好。後台在 `%USERPROFILE%\.manystride\state` 自動建立 `workspace.json`、`mock.json` 或 `research.json`，各模式獨立存放。新網址需另行允許桌面通知。

若要自行指定 Node.js，請將環境變數 `MANYSTRIDE_NODE` 設為執行檔的絕對路徑。若要指定已存在的 Codex 資料目錄，請使用 `CODEX_HOME`。

`%LOCALAPPDATA%\ManyStride` 下的 `runtime\<相依套件版本>` 包含獨立的 node_modules，每份建置有各自的版本子目錄和 dist。cache 存放鎖、圖示與最後成功版本，logs 記錄各模式最近的啟動時間與版本。private 下的連線資料含權杖，不要分享或提交。

更新前先等工作完成，關閉原本的網頁後台。安裝、適配或 Vite 建置失敗時不會覆蓋成功版本，執行 `"ManyStride-Windows.cmd" --previous` 可使用上一次成功的建置。若該版本回報不認得 `fallbackPorts`，請先從 `config.json` 暫時移除這個欄位。

## 開發與驗收

開發測試需要讓終端機能直接使用 Node.js 與 npm，再於 repo 根目錄執行 `npm ci --ignore-scripts`。一般使用者直接雙擊即可。所有平台轉換集中於 build/adapt.mjs，轉換位置或數量不符會停止建置。修改共用功能時請同步驗證兩個平台。

```bat
node --test windows/tests/port.test.mjs
node windows/tests/ui.mjs
node windows/tests/bridge.mjs
node windows/tests/native.mjs
```

- port 測試使用暫存目錄，檢查建置、路徑、檔案界限、Skills、埠號與 Mock。
- ui 需要 Chrome，將既有功能測試放入 Windows 版本中執行。
- bridge 需要原生 Codex CLI。使用獨立 CODEX_HOME 和本機模擬模型，測試兩個獨立對話、驗證失敗、雙端批准、附件、追加與停止。Windows 會編譯並使用實際包裝器，其他平台只驗證 Node 橋接邏輯。
- native 只在 Windows 使用。先雙擊 ManyStride-Windows.cmd 並維持共用連線，再驗證 CLI、桌面註冊、捷徑和額外用戶端。此檢查不會送出對話訊息。

<a id="windows-11-x64-人工驗收"></a>

### Windows x64 人工驗收

- [ ] 全新標準帳號、中文使用者名稱、含空白與特殊字元的本機目錄可以啟動。桌面捷徑和 OneDrive 桌面位置正確。
- [ ] 同時雙擊只有一個後台，其他模式與已占用的埠不會被誤認或停止。
- [ ] 兩個專案平行執行，在網頁與官方桌面版交替送出、追加、批准、拒絕及停止。同一請求只處理一次，另一端立即清除。
- [ ] 選擇資料夾、回到桌面對話、開啟 HTML、PPTX、圖片、影片、文字與 Markdown。驗證跨專案檔案遭拒。
- [ ] 驗證 Skills 建立、限定專案、修改與還原，並在另一專案確認可見性。
- [ ] 關閉 ManyStride 後台，確認其他 CLI 及桌面工作仍可繼續。
