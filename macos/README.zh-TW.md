# ManyStride for macOS

[English](README.md) · **繁體中文**

[回到 ManyStride 首頁](../README.zh-TW.md) · [Windows 使用指南](../windows/README.zh-TW.md) · [操作手冊](../docs/parallel-features.zh-TW.md)

## 第一次使用

1. [下載 ZIP](https://github.com/Ann0831/ManyStride/archive/refs/heads/main.zip) 並解壓縮到本機，或用 Git 複製 [Ann0831/ManyStride](https://github.com/Ann0831/ManyStride)。請保留啟動檔與其他專案檔案的相對位置。
2. 登入內含 Codex 的相容 ChatGPT 桌面版，或安裝 Codex CLI 並執行 `codex login`。
3. 在 Finder 開啟專案資料夾，雙擊 `ManyStride-macOS.command`。首次啟動請連上網路。

啟動器會優先沿用相容的 Node.js。若缺少可用的執行環境，會下載含 npm 的 [Node.js 24.24.0](https://nodejs.org/en/blog/release/v24.24.0)，核對 SHA-256 後解壓縮到使用者資料夾，再自動安裝必要套件。通常無須管理員權限。

若只安裝 CLI，可使用獨立模式。若要和桌面版同步，請參閱[共用桌面服務](#共用桌面服務)。

啟動後請保留終端機視窗。再次雙擊會沿用正在執行的服務。若瀏覽器沒有自動開啟，請使用終端機顯示的網址。結束時，在啟動服務的終端機按 **Control+C**。

## 套件與本機資料位置

啟動器會把 npm 套件裝在你複製或解壓縮的 ManyStride 資料夾內，不會變更全域 npm 套件或其他專案的相依套件。請確認你有這個資料夾的寫入權限。

| 內容 | 預設位置 |
| --- | --- |
| npm 套件與前端建置結果 | 與 `ManyStride-macOS.command` 同一層的 `node_modules/` 和 `dist/` |
| Node.js 與 npm（需要時才下載） | `~/Library/Application Support/ManyStride/node/` |
| 桌面捷徑紀錄 | `~/Library/Application Support/ManyStride/shortcuts/` |
| 選用的[啟動設定](#macos-安裝位置與連接埠) | `~/.manystride/config.json` |
| 工作區與偏好設定 | `~/.manystride/state/workspace.json`，兩種模擬模式分別使用同目錄下的 `mock.json` 和 `research.json` |
| 執行中工作區的連接埠紀錄 | `~/.manystride/run/workspace.json` |
| 桌面共用連線的通訊端 | `~/.codex-manystride/desktop.sock` |
| 送出的文件、影片副本及以檔案傳送的長訊息 | `~/.codex-manystride/attachments/` |
| [專案限定 Skills](../docs/guide.zh-TW.md#可用範圍) | `~/.manystride/project-specific-skills/`，各指定專案的 `.agents/skills/` 內會建立連結 |

在 Finder 按 **Command+Shift+G** 即可貼上資料夾路徑。`~` 代表你的家目錄。

對話歷史由 Codex 管理，其資料目錄預設為 `~/.codex/`，可用 `CODEX_HOME` 指定。若指定其他 Codex 資料目錄，專案限定 Skills 會改存於 `$CODEX_HOME/.manystride/project-specific-skills/`。工作區偏好與附件仍存放在上表的位置。

編輯或封存 Skill 時，ManyStride 會視需要在 Codex 資料目錄下建立版本備份（`manystride-history`）、適用範圍紀錄（`manystride-scopes`）和封存資料夾（`manystride-archive`）。

從舊版升級時，部分資料可能仍沿用 `Parallel`、`.parallel` 或 `.codex-parallel` 目錄。

## 桌面捷徑

在想用的那份專案裡雙擊 `ManyStride-macOS.command`，桌面上的 `ManyStride.command` 就會指向它，即使原資料夾還在也能切換。搬移資料夾後，請從新位置開啟一次。原有服務會繼續執行，直到你將它停止。

啟動器會在 `~/Library/Application Support/ManyStride/shortcuts/` 記錄捷徑目標和識別資訊。其他同名項目會保留。若刪除捷徑，下次啟動正式版時會補建。拒絕桌面存取不影響啟動。Mock 模式和 `npm start` 不會改動捷徑。

## 共用桌面服務

1. 雙擊專案目錄內的 `ManyStride-macOS.command`，保持終端機與網頁開啟。左下角顯示「已連接桌面服務」即可共用。
2. 若 ChatGPT 已用獨立模式開啟，按網頁的「切換共用模式」。等任務結束後在 ChatGPT 按 ⌘Q 完整退出，不要自行重開。ManyStride 會等待最多 10 分鐘，只重開一次，並等桌面握手後再驗證共用服務。這段期間可取消等待，草稿保留在目前分頁，不會自動重送。若顯示獨立模式，請勿從網頁接續已由桌面開啟的對話。
3. 按專案旁的 ＋ 或「選擇專案」加入工作區。點開卡片，點對話名稱進入對話，按 ↗ 回到桌面。已連上同一服務的對話顯示「已同步」。網頁會訂閱工作區、目前專案清單與開啟中的對話。移出專案不會刪除對話或中斷任務。
4. 任一端可以送出訊息、在執行中追加指令或停止。批准請求以 Codex 實際發出的事件為準。收到決定後另一邊會清除請求。網頁處理指令、檔案、額外權限與結構化提問。桌面專屬工具和其他要求請在桌面處理。請避免兩端同時按送出或同時批准。
5. 要關閉網頁服務，在啟動終端機按 Control+C。要恢復普通桌面版，完成任務後退出 App，再從應用程式啟動。捷徑只對本次啟動設定 CODEX_CLI_PATH，沒有修改 App、登入資料或全域環境。桌面 App 掌管共用服務，退出可能中斷回合。

## 啟動疑難排解

若自動安裝失敗，請檢查網路與資料夾權限，手動安裝[含 npm 的 Node.js LTS](https://nodejs.org/en/download/) 後重新雙擊。若曾指定 `MANYSTRIDE_NODE`，請檢查路徑或取消設定。也可移除錯誤訊息中的個人路徑與金鑰後，向 GPT 或 Codex 求助。

- **找不到 Node.js 或 npm**　重新開啟終端機，執行 `node -v` 和 `npm -v`。若終端機能找到 Node.js，但雙擊無法啟動，請依下方說明設定 `MANYSTRIDE_NODE`。
- **解壓縮後啟動檔缺少執行權限**　確認下載來源和檔案內容後，在專案根目錄的終端機執行 `zsh "./ManyStride-macOS.command"`。
- **顯示獨立模式**　先確認桌面版支援 Codex 且已登入。若桌面仍在執行任務，請等它結束後再切換共用模式。

## macOS 安裝位置與連接埠

雙擊啟動時會從 `PATH`、Homebrew 與官方安裝包的常見位置、Volta 和 nvm 尋找可用的 Node.js，不會修改 Shell 設定檔。首次安裝套件需要 npm。

一般使用者無須建立設定檔。想改連接埠或指定程式位置時，請自行建立 `~/.manystride/config.json`（UTF-8）。同一帳號下的各份 ManyStride 共用這一份設定，專案資料夾裡的同名檔案不生效。下方是預設值，只需填寫要改的欄位。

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
- `chatgptApp` 可指定完整路徑，例如 `"/Users/alex/Apps/ChatGPT.app"`。預設會搜尋系統和使用者的「應用程式」資料夾，再查詢 macOS 登記的位置。
- `codexCli` 可指定獨立模式的 Codex 執行檔。預設先找 `PATH` 裡的 `codex`，再找 ChatGPT 內附的版本。

路徑請用絕對路徑。省略路徑或填 `null` 會自動偵測。等任務完成後停止舊服務，再重新啟動並開啟終端機顯示的網址。換埠後會沿用本機工作區和偏好。新網址需另行允許桌面通知。

若要自行指定 Node.js，請將環境變數 `MANYSTRIDE_NODE` 設為執行檔的絕對路徑。若要指定已存在的 Codex 資料目錄，請使用 `CODEX_HOME`。
