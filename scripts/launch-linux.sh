#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/home/wzj/文档/Antigravity/pirten"
LOG_DIR="$HOME/.config/pirten-orchestrator"
LOG_FILE="$LOG_DIR/launch.log"
mkdir -p "$LOG_DIR"

export PATH="/home/wzj/.nvm/versions/node/v24.21.0/bin:/mnt/common/rea/.npm-global/bin:$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/bin:/usr/bin:$PATH"

{
  echo "=== Launch at $(date -Iseconds) ==="
  cd "$APP_DIR"
  exec "$APP_DIR/node_modules/.bin/electron" --gtk-version=3 --class=pirten-orchestrator "$APP_DIR" "$@"
} >>"$LOG_FILE" 2>&1
