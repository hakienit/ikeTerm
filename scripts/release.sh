#!/usr/bin/env bash
# Publishes the version in tauri.conf.json for macOS (Apple silicon) and Windows (x64) as a release of the public
# installers repo hakienit/ikeTerm-releases (the only repo the in-app updater reads).
# macOS is built and signed here; Windows by the windows-build workflow on the pushed commit, downloaded from it.
# Before running: bump "version" in src-tauri/tauri.conf.json, src-tauri/Cargo.toml and package.json, and in both lock files (the build
# rewrites a stale Cargo.lock, and a changed checkout is not published), commit, push.
# Versions stay 0.0.N (N 1-99) until the official release.
# The in-app updater reads latest.json from the latest release (endpoint in tauri.conf.json).
# `--add-windows` adds the Windows build to a release that has only macOS (same version, same commit).
# iketerm-host (the host alone, for a remote machine) is taken from the ci run of the same commit (job host-binary) for macOS, Linux and
# Windows, so that run must have passed.
# The macOS app is signed with the certificate whose SHA-1 is in scripts/mac-signing.sha1 (made by scripts/mac-signing-cert.sh, IKE-356), and
# the app inside the update archive is checked before anything is published (docs/macos-signing-spec.md, D4).
# The updater key has a password. It is read from the login keychain (service ikeTerm-updater-key, account iketerm.key; made by
# scripts/updater-key-password.sh) before any gh call or build, and goes only into the environment of `npm run tauri build`.
# The Windows build reads the key and its password from the GitHub environment `release`; the owner approves that run on its page.
set -euo pipefail
case $- in *x*) echo "refusing to run with xtrace on: it would print the updater key" >&2; exit 1 ;; esac
cd "$(dirname "$0")/.."

key="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/iketerm.key}"
add_windows=${1:-}

# Fail closed, before any git or gh call: no password in the keychain, no release. --add-windows builds nothing here.
login="$HOME/Library/Keychains/login.keychain-db"
unset pw # a name the caller exported would stay exported, and every child process would get the password
if [ "$add_windows" != "--add-windows" ]; then
  [ -f "$key" ] || { echo "Khong thay khoa cap nhat / no updater key at $key" >&2; exit 1; }
  pw=$(/usr/bin/security find-generic-password -s ikeTerm-updater-key -a iketerm.key -w "$login" 2>/dev/null) || pw=
  [ -n "$pw" ] || {
    echo "Thieu mat khau khoa cap nhat trong keychain dang nhap (service ikeTerm-updater-key, account iketerm.key); chay scripts/updater-key-password.sh." >&2
    echo "No updater key password in the login keychain (service ikeTerm-updater-key, account iketerm.key): run scripts/updater-key-password.sh." >&2
    exit 1
  }
fi

# Fail closed, before any git or gh call: without the pinned certificate there is no release, since an unsigned one makes every user grant
# macOS permissions again. --add-windows builds nothing here. `find-certificate -a` exits 0 with no match, so its SHA-1 lines are read.
if [ "$add_windows" != "--add-windows" ]; then
  pin=$(tr -d '[:space:]' <scripts/mac-signing.sha1 | tr 'a-f' 'A-F')
  [[ "$pin" =~ ^[0-9A-F]{40}$ ]] || { echo "scripts/mac-signing.sha1 does not hold a SHA-1" >&2; exit 1; }
  certs=$(/usr/bin/security find-certificate -a -c "ikeTerm Local Signing" -Z "$HOME/Library/Keychains/login.keychain-db" 2>/dev/null \
    | awk '/^SHA-1/ {print toupper($3)}') || certs=
  grep -qx "$pin" <<<"$certs" || {
    echo "the signing certificate \"ikeTerm Local Signing\" ($pin) is not in the login keychain: no release without it" >&2
    exit 1
  }
fi

version=$(python3 -c 'import json;print(json.load(open("src-tauri/tauri.conf.json"))["version"])')
repo=hakienit/ikeTerm-releases
code=hakienit/ikeTerm
bundle=src-tauri/target/release/bundle/macos
out=$(mktemp -d)
commit=$(git rev-parse HEAD)

[[ "$version" =~ ^0\.0\.([1-9][0-9]?)$ ]] || { echo "version $version is not 0.0.N (N 1-99)"; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "commit your changes first"; exit 1; }
git fetch -q origin main
[ "$(git rev-parse origin/main)" = "$commit" ] || { echo "push this commit to main first: Windows is built from it"; exit 1; }
if [ "$add_windows" = "--add-windows" ]; then
  notes=$(gh release view "v$version" --repo "$repo" --json body -q .body) || { echo "v$version is not released yet"; exit 1; }
  # The same version is not enough: main may have moved on since the release (IKE-360). The notes name the commit, shortened.
  built=$(sed -n 's/.*built from \([0-9a-f]\{7,40\}\).*/\1/p' <<<"$notes")
  [[ -n "$built" && "$commit" == "$built"* ]] || { echo "v$version was built from '$built' and main is now $commit: a Windows build of another commit is not added to it" >&2; exit 1; }
elif gh release view "v$version" --repo "$repo" >/dev/null 2>&1; then
  echo "v$version is already released in $repo"; exit 1
fi

# iketerm-host: the builds of the ci run of this commit, checked before anything is built here.
ci=$(gh run list --repo "$code" --workflow ci.yml --commit "$commit" --json databaseId,conclusion -q '[.[] | select(.conclusion == "success")][0].databaseId')
[ -n "$ci" ] || { echo "no passing ci run for $commit: iketerm-host is taken from it"; exit 1; }
hosts=()
for pair in macOS:macos-aarch64 Linux:linux-x86_64 Windows:windows-x86_64; do
  os=${pair%%:*} name=iketerm-host-${pair#*:}
  gh run download "$ci" --repo "$code" --name "iketerm-host-$os" --dir "$out/host-$os"
  src=$(ls "$out/host-$os"/iketerm-host*)
  [ "$os" = Windows ] && name="$name.exe"
  cp "$src" "$out/$name"
  chmod +x "$out/$name"
  hosts+=("$out/$name")
done

# Windows: start the build now, it runs while macOS builds here.
# gh answers with the address of the run it started. The latest run in the list may be the one of an earlier release (IKE-360).
run=$(gh workflow run windows-build.yml --repo "$code" --ref main -f ref="$commit")
run=${run##*/actions/runs/}
[[ "$run" =~ ^[0-9]+$ ]] || { echo "GitHub did not name the windows-build run it started (gh 2.101 does): '$run'" >&2; exit 1; }

if [ "$add_windows" != "--add-windows" ]; then
  export PATH="$HOME/.cargo/bin:$PATH"
  # Prefix assignments: the key and the password are in the environment of this one command only, never exported, never on argv.
  # The updater key stays a shell assignment: as an argument of `env` it would show in `ps`. Only the public SHA-1 is an argument.
  TAURI_SIGNING_PRIVATE_KEY=$(cat "$key") TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$pw" \
    env -u APPLE_CERTIFICATE -u APPLE_CERTIFICATE_PASSWORD -u APPLE_ID -u APPLE_PASSWORD -u APPLE_TEAM_ID -u APPLE_API_ISSUER \
    -u APPLE_API_KEY -u APPLE_API_KEY_PATH APPLE_SIGNING_IDENTITY="$pin" npm run tauri build
  unset pw

  # What is checked is what is published: from here on only the copies in $out (private to this user, mktemp -d) are read, so another build in
  # this checkout, while Windows is waited for, changes nothing.
  cp "$bundle/ikeTerm.app.tar.gz" "$bundle/ikeTerm.app.tar.gz.sig" src-tauri/target/release/bundle/dmg/ikeTerm_"$version"_*.dmg "$out/"
  bundle=$out
  # macOS is built from this checkout and Windows from $commit: they are the same source only if nothing moved during the build.
  [ "$(git rev-parse HEAD)" = "$commit" ] && [ -z "$(git status --porcelain)" ] || {
    echo "not published: this checkout changed during the build, so macOS may not be $commit" >&2
    git status --short >&2
    exit 1
  }

  # The gate: the app an update installs is the one inside the archive, so that one is checked.
  unsigned() { echo "not published: $1" >&2; exit 1; }
  mkdir "$out/gate"
  tar -xzf "$bundle/ikeTerm.app.tar.gz" -C "$out/gate"
  app="$out/gate/ikeTerm.app"
  /usr/bin/codesign --verify --deep --strict "$app" || unsigned "the signature of the app in the archive does not verify"
  dr=$(/usr/bin/codesign -d -r- "$app" 2>&1) || unsigned "the requirement of the app cannot be read"
  if ! grep -q 'identifier "vn.ikeha.iketerm"' <<<"$dr" || ! grep -qi "H\"$pin\"" <<<"$dr" || grep -q cdhash <<<"$dr"; then
    unsigned "macOS would not know the app by its id and the pinned certificate: $dr"
  fi
  flags=$(/usr/bin/codesign -dv "$app" 2>&1 | grep -oE 'flags=[^ ]*') || unsigned "the signature flags of the app cannot be read"
  case $flags in *runtime*) unsigned "the app has the hardened runtime ($flags)" ;; esac
  rm -rf "$out/gate"
fi

gh run watch "$run" --repo "$code" --exit-status >/dev/null
# In a folder of its own: no file of the artifact can take the place of a checked macOS one.
gh run download "$run" --repo "$code" --name windows --dir "$out/windows"
exe="$out/windows/ikeTerm_${version}_x64-setup.exe"
[ -f "$exe" ] && [ -f "$exe.sig" ] || { echo "the windows-build run $run has no signed installer of version $version" >&2; exit 1; }

if [ "$add_windows" = "--add-windows" ]; then
  gh release download "v$version" --repo "$repo" --pattern latest.json --dir "$out"
else
  python3 - "$version" "$repo" "$bundle/ikeTerm.app.tar.gz.sig" > "$out/latest.json" <<'PY'
import json, sys, datetime
version, repo, sig = sys.argv[1:]
entry = {"signature": open(sig).read().strip(), "url": f"https://github.com/{repo}/releases/download/v{version}/ikeTerm.app.tar.gz"}
print(json.dumps({"version": version, "notes": "", "pub_date": datetime.datetime.now(datetime.UTC).isoformat(),
                  "platforms": {"darwin-aarch64": entry, "darwin-aarch64-app": entry}}, indent=2))
PY
fi
# The Windows entry: the NSIS installer is the update itself.
python3 - "$out/latest.json" "$exe" "$version" "$repo" <<'PY'
import json, os, sys
path, exe, version, repo = sys.argv[1:]
m = json.load(open(path))
entry = {"signature": open(exe + ".sig").read().strip(), "url": f"https://github.com/{repo}/releases/download/v{version}/{os.path.basename(exe)}"}
m["platforms"]["windows-x86_64"] = entry
m["platforms"]["windows-x86_64-nsis"] = entry
json.dump(m, open(path, "w"), indent=2)
PY

notes="ikeTerm $version for macOS (Apple silicon) and Windows (x64), built from $commit. iketerm-host (the host alone, for a remote machine reached over SSH): macOS (Apple silicon), Linux (x86_64), Windows (x64)."
if [ "$add_windows" = "--add-windows" ]; then
  # --clobber deletes a file before it uploads the new one. latest.json is what every installed app reads, so it goes last and alone.
  gh release upload "v$version" "$exe" "${hosts[@]}" --repo "$repo" --clobber
  gh release edit "v$version" --repo "$repo" --notes "$notes"
  gh release upload "v$version" "$out/latest.json" --repo "$repo" --clobber || {
    echo "latest.json may be missing from v$version, and then no app finds an update. Upload it now:" >&2
    echo "  gh release upload v$version '$out/latest.json' --repo $repo --clobber" >&2
    exit 1
  }
else
  dmg=$(ls "$out"/ikeTerm_"$version"_*.dmg)
  gh release create "v$version" "$dmg" "$bundle/ikeTerm.app.tar.gz" "$bundle/ikeTerm.app.tar.gz.sig" "$exe" "$out/latest.json" "${hosts[@]}" \
    --repo "$repo" --title "v$version" --notes "$notes"
fi
echo "published v$version: https://github.com/$repo/releases/tag/v$version"
