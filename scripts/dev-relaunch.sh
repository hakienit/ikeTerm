#!/usr/bin/env bash
# Rebuilds ikeTerm Dev, replaces the copy in /Applications and opens it. It stops the old Dev app by its process id, never by name:
# a name match could also hit the release app, and the Claude session running inside it.
set -euo pipefail
cd "$(dirname "$0")/.."

app="ikeTerm Dev"
bin="/Applications/$app.app/Contents/MacOS/iketerm"

npm run build:dev

# Only the process that runs the Dev binary: `pgrep -f` on the full path, which the release app's path does not contain.
for pid in $(pgrep -f "$bin" || true); do
  kill "$pid" 2>/dev/null || true
done
for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -f "$bin" >/dev/null || break; sleep 0.5; done

rm -rf "/Applications/$app.app"
cp -R "src-tauri/target/debug/bundle/macos/$app.app" /Applications/
open -a "$app"
echo "$app rebuilt and opened. Control port: scripts/devbridge.py 'return document.title'"
