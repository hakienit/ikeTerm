#!/usr/bin/env bash
# Rebuilds ikeTerm Dev, replaces the copy in /Applications and opens it. It stops the old Dev app by its process id, never by name:
# a name match could also hit the release app, and the Claude session running inside it.
set -euo pipefail
cd "$(dirname "$0")/.."

app="ikeTerm Dev"
bin="/Applications/$app.app/Contents/MacOS/iketerm"
built="src-tauri/target/debug/bundle/macos/$app.app"

# IKE-356: sign with the local certificate when the login keychain holds the pinned one (docs/macos-signing-spec.md D2, D4),
# so macOS keeps folder grants across rebuilds. Anyone without it builds unsigned, as before.
pin=$(tr -d '[:space:]' 2>/dev/null <scripts/mac-signing.sha1 | tr 'a-f' 'A-F' || true)
signed=0
if [[ $pin =~ ^[0-9A-F]{40}$ ]] && /usr/bin/security find-certificate -a -c "ikeTerm Local Signing" -Z \
  "$HOME/Library/Keychains/login.keychain-db" 2>/dev/null | awk '/^SHA-1/ {print toupper($3)}' | grep -qx "$pin"; then
  signed=1
  env -u APPLE_CERTIFICATE -u APPLE_CERTIFICATE_PASSWORD -u APPLE_ID -u APPLE_PASSWORD -u APPLE_TEAM_ID -u APPLE_API_ISSUER \
    -u APPLE_API_KEY -u APPLE_API_KEY_PATH APPLE_SIGNING_IDENTITY="$pin" npm run build:dev
else
  echo "unsigned build: grants reset on rebuild" >&2
  npm run build:dev
fi

# Before the installed app is deleted: the new bundle's seal holds and macOS will remember it by the bundle id and certificate.
if [ "$signed" = 1 ]; then
  /usr/bin/codesign --verify --deep --strict "$built" || { echo "signed build failed verify; the installed app is kept" >&2; exit 1; }
  dr=$(/usr/bin/codesign -d -r- "$built" 2>&1) || { echo "cannot read the requirement; the installed app is kept" >&2; exit 1; }
  if ! grep -q 'identifier "vn.ikeha.iketerm.dev"' <<<"$dr" || ! grep -qi "H\"$pin\"" <<<"$dr" || grep -q cdhash <<<"$dr"; then
    echo "signed build has an unexpected requirement; the installed app is kept:" >&2
    echo "$dr" >&2
    exit 1
  fi
fi

# Only the process that runs the Dev binary: `pgrep -f` on the full path, which the release app's path does not contain.
for pid in $(pgrep -f "$bin" || true); do
  kill "$pid" 2>/dev/null || true
done
for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -f "$bin" >/dev/null || break; sleep 0.5; done

rm -rf "/Applications/$app.app"
cp -R "$built" /Applications/
open -a "$app"
echo "$app rebuilt and opened. Control port: scripts/devbridge.py 'return document.title'"
