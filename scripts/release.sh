#!/usr/bin/env bash
# macOS only: it writes a latest.json without a Windows entry.
# Builds the signed update bundle for the version in tauri.conf.json and publishes it as a release of the public
# installers repo hakienit/ikeTerm-releases (the code repo is private, so its release links are 404 to the updater).
# Before running: bump "version" in src-tauri/tauri.conf.json, src-tauri/Cargo.toml and package.json, and commit.
# Versions stay 0.0.N (N 1-99) until the official release.
# The in-app updater reads latest.json from the latest release (endpoint in tauri.conf.json).
set -euo pipefail
cd "$(dirname "$0")/.."

key="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/iketerm.key}"
version=$(python3 -c 'import json;print(json.load(open("src-tauri/tauri.conf.json"))["version"])')
repo=hakienit/ikeTerm-releases
bundle=src-tauri/target/release/bundle/macos

[[ "$version" =~ ^0\.0\.([1-9][0-9]?)$ ]] || { echo "version $version is not 0.0.N (N 1-99)"; exit 1; }
if gh release view "v$version" --repo "$repo" >/dev/null 2>&1; then echo "v$version is already released in $repo"; exit 1; fi
[ -z "$(git status --porcelain)" ] || { echo "commit your changes first"; exit 1; }

export PATH="$HOME/.cargo/bin:$PATH"
TAURI_SIGNING_PRIVATE_KEY=$(cat "$key") TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npm run tauri build

python3 - "$version" "$repo" "$bundle/ikeTerm.app.tar.gz.sig" > "$bundle/latest.json" <<'PY'
import json, sys, datetime
version, repo, sig = sys.argv[1:]
entry = {"signature": open(sig).read().strip(), "url": f"https://github.com/{repo}/releases/download/v{version}/ikeTerm.app.tar.gz"}
print(json.dumps({"version": version, "notes": "", "pub_date": datetime.datetime.now(datetime.UTC).isoformat(),
                  "platforms": {"darwin-aarch64": entry, "darwin-aarch64-app": entry}}, indent=2))
PY

dmg=$(ls src-tauri/target/release/bundle/dmg/ikeTerm_"$version"_*.dmg)
gh release create "v$version" "$dmg" "$bundle/ikeTerm.app.tar.gz" "$bundle/ikeTerm.app.tar.gz.sig" "$bundle/latest.json" \
  --repo "$repo" --title "v$version" --notes "ikeTerm $version for macOS (Apple silicon), built from $(git rev-parse --short HEAD)."
