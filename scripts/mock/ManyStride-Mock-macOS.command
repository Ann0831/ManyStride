#!/bin/zsh
cd "${0:A:h}/../.." || exit 1
source ./backend/runtime.zsh || exit 1
# With default settings we can reopen a running mock even without Node.
needs_runtime=1
if [[ -e "$HOME/.manystride/config.json" || -L "$HOME/.manystride/config.json" ]]; then
  manystride_runtime || exit 1
  manystride_port --mock || exit 1
  needs_runtime=0
else
  manystride_listen_port=4388
fi
url="http://127.0.0.1:$manystride_listen_port/"
function manystride_mock_ready() {
  local html
  html=$(curl --noproxy '*' -fsS --max-time 2 "$url" 2>/dev/null) || return 1
  [[ "$html" == *'<body data-mock>'* ]] || return 1
  if [[ "$html" == *'src="/frontend/bootstrap.js"'* || "$html" == *'src="/src/bootstrap.js"'* ]]; then
    echo '舊版 Mock 後台正在執行。請先保存草稿，在原本啟動 Mock 的終端機按 Control+C，再雙擊模擬版啟動檔。'
    exit 1
  fi
  return 0
}
if manystride_mock_ready; then
  open "$url"
  exit 0
fi
if (( needs_runtime )); then manystride_runtime || exit 1; fi
manystride_prepare || exit 1
"$MANYSTRIDE_NODE" backend/server.js --mock --port="$manystride_listen_port" &
pid=$!
trap 'kill "$pid" 2>/dev/null' EXIT
for i in {1..60}; do
  kill -0 "$pid" 2>/dev/null || { echo "啟動失敗，請檢查 $manystride_listen_port 連接埠。"; exit 1; }
  if manystride_mock_ready; then
    echo 'Mock 模式使用模擬資料。按 Control+C 停止並清除模擬記錄。'
    open "$url"
    wait "$pid"
    exit
  fi
  sleep 0.15
done
echo 'Mock 模式啟動逾時。'
exit 1
