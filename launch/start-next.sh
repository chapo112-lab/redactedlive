#!/usr/bin/env bash
# Start redactedLive Next. Safe to double-click on Linux, or to call from the Mac launcher.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.bun/bin:/usr/local/bin:$PATH"
if ! command -v bun >/dev/null 2>&1; then
  echo ""
  echo "Bun is not installed, so Next cannot start yet."
  echo "Install it from https://bun.sh and then double-click this again."
  echo "Classic is unchanged."
  echo ""
  if [ -t 0 ]; then read -r -p "Press Enter to close." || true; fi
  exit 1
fi
bun install
echo ""
echo "redactedLive Next will open at http://localhost:4713/next.html"
echo "Classic stays on http://localhost:4703 if you start it separately."
echo ""
exec bun run next
