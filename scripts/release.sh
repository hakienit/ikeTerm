#!/usr/bin/env bash
# macOS only: it writes a latest.json without a Windows entry. Releases of both platforms come from the tag-triggered workflow (.github/workflows/release.yml).
# Builds the signed update bundle for the version in tauri.conf.json and publishes it as a GitHub release.
# Before running: bump "version" in src-tauri/tauri.conf.json and src-tauri/Cargo.toml, and commit.
# The in-app updater reads latest.json from the latest release (endpoint in tauri.conf.json).
set -euo pipefail
cd "$(dirname "$0")/.."

key="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/iketerm.key}"
version=$(python3 -c 'import json;print(json.load(open("src-tauri/tauri.conf.json"))["version"])')
repo=hakienit/ikeTerm
bundle=src-tauri/target/release/bundle/macos

export PATH="$HOME/.cargo/bin:$PATH"
TAURI_SIGNING_PRIVATE_KEY=$(cat "$key") TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npm run tauri build

python3 - "$version" "$repo" "$bundle/ikeTerm.app.tar.gz.sig" > "$bundle/latest.json" <<'PY'
import json, sys, datetime
version, repo, sig = sys.argv[1:]
entry = {"signature": open(sig).read().strip(), "url": f"https://github.com/{repo}/releases/download/v{version}/ikeTerm.app.tar.gz"}
print(json.dumps({"version": version, "notes": "", "pub_date": datetime.datetime.now(datetime.UTC).isoformat(),
                  "platforms": {"darwin-aarch64": entry, "darwin-aarch64-app": entry}}, indent=2))
PY

gh release create "v$version" "$bundle/ikeTerm.app.tar.gz" "$bundle/ikeTerm.app.tar.gz.sig" "$bundle/latest.json" \
  --repo "$repo" --title "v$version" --generate-notes
