#!/usr/bin/env bash
# Put Next and Classic in the app menu on Zorin / Linux. Run this once.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
MENU="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$MENU"
for pair in "redactedlive-next.desktop|start-next.sh|redactedLive Next" "redactedlive-classic.desktop|start-classic.sh|redactedLive Classic"; do
  IFS='|' read -r file script name <<<"$pair"
  cat > "$MENU/$file" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=$name
Comment=Launch $name
Terminal=true
Categories=AudioVideo;
Exec=$DIR/$script
EOF
  chmod +x "$DIR/$script"
done
echo "Added launchers to $MENU"
echo "You can also double-click launch/start-next.sh"
