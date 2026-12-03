#!/usr/bin/env bash
# Mac only: run MoodHub as a login service (starts at login, restarts if it crashes)
# and keep the Mac from sleeping while it's plugged in and MoodHub is running.
#   ./scripts/install-autostart.sh            install / reinstall
#   ./scripts/install-autostart.sh --remove   stop and remove
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="$PWD"
LABEL=com.moodhub.server
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
if [ "${1:-}" = "--remove" ]; then
  rm -f "$PLIST"
  echo "MoodHub login service removed."
  exit 0
fi

[ -x .venv/bin/python ] || { python3 -m venv .venv && .venv/bin/pip install -q -r requirements.txt; }
pkill -f "m moodhub" 2>/dev/null || true   # stop any copy started by hand
sleep 1

mkdir -p "$(dirname "$PLIST")"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string><string>-s</string>
    <string>$REPO/.venv/bin/python</string><string>-m</string><string>moodhub</string>
  </array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$REPO/.moodhub.log</string>
  <key>StandardErrorPath</key><string>$REPO/.moodhub.log</string>
</dict>
</plist>
EOF

launchctl bootstrap "$DOMAIN" "$PLIST"
sleep 4
if curl -s -m 10 http://127.0.0.1:8000/api/status >/dev/null; then
  echo "MoodHub is running as a login service: http://$(ipconfig getifaddr en0 || echo '<laptop-ip>'):8000"
else
  echo "Service installed but not answering yet. Check $REPO/.moodhub.log"
fi
