#!/usr/bin/env bash
# Start redactedLive Classic. Next is a separate app and is not started here.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.bun/bin:/usr/local/bin:$PATH"
if ! command -v bun >/dev/null 2>&1; then
  echo "Bun is not installed. Install it from https://bun.sh and then double-click this again."
  if [ -t 0 ]; then read -r -p "Press Enter to close." || true; fi
  exit 1
fi
bun install
echo "redactedLive Classic will open at http://localhost:4703"
exec bun run dev
