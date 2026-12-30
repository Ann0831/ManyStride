# Respect existing overrides and installations without changing the user's shell.
manystride_support="$HOME/Library/Application Support/ManyStride"
if [[ ! -e "$manystride_support" && ! -L "$manystride_support" &&
      -d "$HOME/Library/Application Support/Parallel" && ! -L "$HOME/Library/Application Support/Parallel" ]]; then
  manystride_support="$HOME/Library/Application Support/Parallel"
fi

# Finder launches may not have the same PATH as an interactive terminal.
function manystride_find_node() {
  local candidate resolved
  local -a candidates
  if [[ -n "$MANYSTRIDE_NODE" ]]; then
    candidates=("$MANYSTRIDE_NODE")
  else
    candidates=("${(@)^path}/node" /opt/homebrew/bin/node /usr/local/bin/node
      "$HOME/.volta/bin/node" "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin/node(NnOn))
  fi
  for candidate in "${candidates[@]}"; do
    [[ "$candidate" == /* && -f "$candidate" && -x "$candidate" ]] || continue
    # Match Vite's Node range and keep the resolved binary for Desktop.
    resolved=$("$candidate" -p '
      const [major, minor] = process.versions.node.split(".").map(Number);
      const supported = major > 22 || (major === 22 && minor >= 12) || (major === 20 && minor >= 19);
      supported ? process.execPath : ""
    ' 2>/dev/null) || continue
    [[ -n "$resolved" && -x "$resolved" ]] || continue
    export MANYSTRIDE_NODE="$resolved"
    export PATH="${resolved:h}:${candidate:h}:$PATH:/opt/homebrew/bin:/usr/local/bin"
    return 0
  done
  if [[ -n "$MANYSTRIDE_NODE" ]]; then
    echo 'Check MANYSTRIDE_NODE or unset it for automatic setup. 請檢查 Node.js 路徑，或取消 MANYSTRIDE_NODE 設定以啟用自動安裝。' >&2
  fi
  return 1
}

function manystride_port() {
  manystride_listen_port=$("$MANYSTRIDE_NODE" backend/config.js "$@") || return 1
  [[ "$manystride_listen_port" == <1-65535> ]]
}

# Desktop helpers must never download software or prompt on their stdio channel.
function manystride_node() {
  manystride_find_node && return 0
  [[ -n "$MANYSTRIDE_NODE" ]] || print -u2 'Node.js unavailable. Open the workspace launcher to set it up.'
  return 1
}

function manystride_install_help() {
  /bin/cat >&2 <<'HELP'
Setup failed. Check your network, disk space and write access to the extracted project.
Install Node.js LTS with npm from https://nodejs.org/en/download/ and reopen the launcher.
For package errors run "npm ci --include=dev --include=optional --ignore-scripts" in the project folder.
You can ask ChatGPT or Codex for help. Remove personal paths and secrets before sharing errors.

自動安裝失敗。請檢查網路、磁碟空間及專案資料夾的寫入權限。
請從上方官網手動安裝含 npm 的 Node.js LTS，再雙擊啟動。套件安裝失敗可在專案資料夾執行上方指令。
也可以把上方錯誤訊息交給 GPT 或 Codex 協助，請先移除個人路徑、密碼與金鑰。
HELP
  if [[ -t 0 && -t 2 ]]; then
    read -r '?Press Return to close / 按 Return 關閉…'
  fi
  return 1
}

# Only the two launchers call this installer. Publish a fully checked runtime
# in the current user's Library without touching system directories or profiles.
function manystride_fetch_node() {
  /usr/bin/curl -q --fail --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 240 --retry 2 --output "$2" "$1"
}

function manystride_unpack_node() (
  local base=$1 name=$2 expected=$3 work actual lockfd
  umask 077
  /bin/mkdir -p "$base" || return 1
  # A subshell-scoped lock releases automatically on interruption.
  zmodload zsh/system || return 1
  : >> "$base/.install.lock" || return 1
  zsystem flock -t 300 -f lockfd "$base/.install.lock" || return 1
  [[ -d "$base/$name" ]] && return 0
  work=$(/usr/bin/mktemp -d "$base/.install.XXXXXXXX") || return 1
  trap '/bin/rm -rf -- "$work"' EXIT
  print -u2 'Installing Node.js and npm… / 正在安裝 Node.js 與 npm…'
  manystride_fetch_node "https://nodejs.org/dist/v24.24.0/$name.tar.gz" "$work/node.tar.gz" || return 1
  actual=$(LC_ALL=C /usr/bin/shasum -a 256 < "$work/node.tar.gz") || return 1
  if [[ "${actual%% *}" != "$expected" ]]; then
    print -u2 'Node.js SHA-256 mismatch. Installation stopped. / 安裝檔驗證失敗，已停止。'
    return 1
  fi
  /usr/bin/tar -xzf "$work/node.tar.gz" -C "$work" || return 1
  [[ -x "$work/$name/bin/node" && -x "$work/$name/bin/npm" ]] || return 1
  /bin/mv "$work/$name" "$base/$name"
)

function manystride_private_node() {
  local target digest base="$manystride_support/node"
  [[ "$HOME" == /* && "$HOME" != / ]] || return 1
  # Pinned to the official v24.24.0 SHASUMS256.txt.
  case "$(/usr/bin/uname -m)" in
    arm64) target=arm64; digest=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
    x86_64) target=x64; digest=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
    *) print -u2 'Unsupported Mac architecture.'; return 1 ;;
  esac
  local name="node-v24.24.0-darwin-$target"
  if [[ ! -d "$base/$name" ]]; then
    manystride_unpack_node "$base" "$name" "$digest" || return 1
  fi
  [[ -x "$base/$name/bin/npm" ]] || return 1
  export MANYSTRIDE_NODE="$base/$name/bin/node"
  manystride_find_node
}

function manystride_runtime() {
  manystride_find_node && return 0
  if [[ -z "$MANYSTRIDE_NODE" ]]; then
    manystride_private_node && return 0
  fi
  manystride_install_help
}

function manystride_prepare() {
  local result
  "$MANYSTRIDE_NODE" backend/frontend-assets.js --prepare && return 0
  result=$?
  # A standalone Node binary may be usable even when npm is missing.
  if (( result == 78 )) && manystride_private_node; then
    "$MANYSTRIDE_NODE" backend/frontend-assets.js --prepare && return 0
  fi
  manystride_install_help
}
