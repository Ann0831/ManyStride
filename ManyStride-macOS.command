#!/bin/zsh
launcher=${0:A}
cd "${launcher:h}" || exit 1
source ./backend/runtime.zsh || exit 1
zmodload zsh/datetime && shortcut_started=$EPOCHREALTIME
manystride_runtime || exit 1
manystride_port || exit 1
# Keep Desktop permission prompts and shortcut failures off the startup path.
(
  # Different copies share the same desktop, even on different ports.
  shortcut_dir="$manystride_support/shortcuts"
  mkdir -p -m 700 "$shortcut_dir" || exit 1
  if zmodload zsh/system && zsystem supports flock; then
    : >> "$shortcut_dir/desktop.lock" || exit 1
    zsystem flock -t 10 "$shortcut_dir/desktop.lock" || exit 1
  fi
  "$MANYSTRIDE_NODE" scripts/mac-shortcut.mjs "$shortcut_started"
) </dev/null >/dev/null 2>&1 &!
function show_manystride() {
  local mode
  mode=$(curl --noproxy '*' --max-time 6 -fsS "$url/api" -H "Origin: $url" -H 'Content-Type: application/json' -d '{"op":"state"}' 2>/dev/null | "$MANYSTRIDE_NODE" -e 'try{const s=JSON.parse(require("fs").readFileSync(0,"utf8"));if(typeof s.shared==="boolean")console.log(s.shared?"shared":"standalone")}catch{}')
  case "$mode" in
    shared) echo '已連接桌面服務。' ;;
    standalone) echo '獨立模式已啟動，桌面對話的即時操作與批准尚未同步。'
      echo '若已安裝支援的 ChatGPT 桌面版，可在網頁按「切換共用模式」。' ;;
    *) echo '網頁已啟動，但無法確認 Codex 連線。請查看終端機錯誤或網頁左下角。' ;;
  esac
  echo "$url/"
  open "$url/"
}
# A workspace may still be running on a fallback after the preferred port cleared.
existing=$("$MANYSTRIDE_NODE" backend/workspace-port.js) || exit 1
if [[ "$existing" == <1-65535> ]]; then
  url="http://127.0.0.1:$existing"
  show_manystride
  exit 0
fi
manystride_prepare || exit 1
"$MANYSTRIDE_NODE" backend/desktop-session.js || exit 1
# Only the server knows the actual bound port, especially for OS allocation.
ready_file=$(mktemp "${TMPDIR:-/tmp}/manystride-ready.XXXXXXXX") || exit 1
"$MANYSTRIDE_NODE" backend/server.js > "$ready_file" &
pid=$!
trap 'kill "$pid" 2>/dev/null; rm -f -- "$ready_file"' EXIT
for i in {1..80}; do
  if IFS= read -r address < "$ready_file"; then
    actual=${address#http://127.0.0.1:}
    if [[ "$actual" != <1-65535> || "$address" != "http://127.0.0.1:$actual" ]]; then
      echo '無法確認工作區網址。'
      exit 1
    fi
    url="$address"
    if [[ "$actual" != "$manystride_listen_port" ]]; then
      echo "已使用備用連接埠 $actual。"
    fi
    show_manystride
    if kill -0 "$pid" 2>/dev/null; then
      echo '保留此視窗，按 Control+C 可關閉網頁服務。'
    fi
    wait "$pid"
    exit $?
  fi
  kill -0 "$pid" 2>/dev/null || [[ -s "$ready_file" ]] || { echo "網頁後台啟動失敗。"; exit 1; }
  sleep 0.15
done
echo '網頁後台啟動逾時。'
exit 1
