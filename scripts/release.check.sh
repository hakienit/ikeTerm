#!/usr/bin/env bash
# Check of scripts/release.sh for the updater key password (IKE-290, AC1 to AC3).
# release.sh runs here with stand-ins for security, git, gh, npm and sleep, a fake key file and a temporary HOME.
# Nothing touches the real key, the real keychain or GitHub. The password is a canary.
set -euo pipefail
src=$(cd "$(dirname "$0")/.." && pwd)
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
mkdir -p "$t/bin" "$t/ctl" "$t/rec" "$t/tmp" "$t/home/Library/Keychains" "$t/repo/scripts" "$t/repo/src-tauri"
# release.sh names security by its absolute path and takes no override (docs/macos-signing-spec.md), so a copy with that path replaced runs here.
grep -q "/usr/bin/security find-generic-password" "$src/scripts/release.sh" || { echo "FAIL: release.sh does not call /usr/bin/security for the password"; exit 1; }
sed "s#/usr/bin/security#$t/bin/security#g" "$src/scripts/release.sh" > "$t/repo/scripts/release.sh"
cp "$src/scripts/mac-signing.sha1" "$t/repo/scripts/"
cp "$src/src-tauri/tauri.conf.json" "$t/repo/src-tauri/"
canary="h6canary-$$-$RANDOM"
printf '%s\n' "$canary" > "$t/ctl/canary"
printf 'FAKEKEY-not-a-key' > "$t/home/key"

# Every stand-in records its argv and its environment into $H6T/rec.
pre='#!/bin/bash
n=${0##*/}
printf "%s\n" "$*" >> "$H6T/rec/$n.argv"
/usr/bin/env >> "$H6T/rec/$n.env"
'
mk() { printf '%s\n%s\n' "$pre" "$2" > "$t/bin/$1"; chmod +x "$t/bin/$1"; }
# The pinned certificate is always there: only the password is tested here (the certificate: scripts/release-signing.check.sh).
mk security 'if [ "$1" = find-certificate ]; then echo "SHA-1 hash: $(cat "$H6T/repo/scripts/mac-signing.sha1")"; exit 0; fi
case $(cat "$H6T/ctl/mode") in
  ok) cat "$H6T/ctl/canary"; exit 0;;
  empty) exit 0;;
  *) exit 44;;
esac'
mk git 'case "$1" in rev-parse) echo abc1234;; esac
exit 0'
mk gh 'case "$1 $2" in
  "release view") [ "$(cat "$H6T/ctl/relview")" = yes ] && echo "built from abc1234."; exit;;
  "workflow run") echo "https://github.com/hakienit/ikeTerm/actions/runs/4242";;
  "run list") echo 4242;;
  "run download") d=; p=; for a in "$@"; do [ "$p" = --dir ] && d=$a; p=$a; done; mkdir -p "$d"; : > "$d/iketerm-host";;
esac
exit 0'
mk npm 'exit 1'
mk env 'exec /usr/bin/env "$@"'
# macOS puts `mktemp -d` in the user's temp folder whatever TMPDIR says: keep release.sh's folder where the leak search looks.
printf '#!/bin/bash\nexec /usr/bin/mktemp -d "$H6T/tmp/XXXXXX"\n' > "$t/bin/mktemp"; chmod +x "$t/bin/mktemp"
printf '#!/bin/bash\nexit 0\n' > "$t/bin/sleep"; chmod +x "$t/bin/sleep"

fail() { echo "FAIL: $*"; echo "--- release.sh output:"; cat "$t/out"; exit 1; }
ok() { echo "ok: $*"; }
rc=0
run() {
  rm -f "$t"/rec/*
  rc=0
  HOME="$t/home" TMPDIR="$t/tmp" H6T="$t" PATH="$t/bin:$PATH" pw=exported-by-the-caller \
    TAURI_SIGNING_PRIVATE_KEY_PATH="$t/home/key" bash "$t/repo/scripts/release.sh" "$@" > "$t/out" 2>&1 || rc=$?
}

# AC1: full release, the keychain answers the canary; npm (stopped with exit 1) alone sees it.
printf ok > "$t/ctl/mode"; printf no > "$t/ctl/relview"
run
[ "$rc" -ne 0 ] || fail "npm stand-in exits 1, release.sh should stop"
grep -qx 'run tauri build' "$t/rec/npm.argv" || fail "the build step was not reached"
grep -qx "TAURI_SIGNING_PRIVATE_KEY_PASSWORD=$canary" "$t/rec/npm.env" || fail "npm does not see the password in its environment"
grep -qx "find-generic-password -s ikeTerm-updater-key -a iketerm.key -w $t/home/Library/Keychains/login.keychain-db" "$t/rec/security.argv" \
  || fail "security was called with other arguments"
# env starts npm, so the password is in its environment too, but never among its arguments (`ps` shows those).
leaks=$(grep -rlF --exclude=npm.env --exclude=env.env -e "$canary" "$t/out" "$t/rec" "$t/tmp" "$t/home" "$t/repo" || true)
[ -z "$leaks" ] || fail "the password is in: $leaks"
ok "AC1: password only in the environment of npm, in no output, argv, record or file"

# AC2: item missing (exit 44) or empty: stop before any git, gh or npm call, naming service and account.
for mode in missing empty; do
  printf '%s' "$mode" > "$t/ctl/mode"
  run
  [ "$rc" -ne 0 ] || fail "$mode: release.sh must exit non-zero"
  for n in gh npm git; do [ ! -e "$t/rec/$n.argv" ] || fail "$mode: $n was called"; done
  grep -q 'ikeTerm-updater-key' "$t/out" && grep -q 'iketerm.key' "$t/out" || fail "$mode: message does not name service and account"
done
ok "AC2: missing or empty item stops before any git, gh or npm call"

# AC3: --add-windows never reads the password.
printf ok > "$t/ctl/mode"; printf yes > "$t/ctl/relview"
run --add-windows
[ ! -e "$t/rec/security.argv" ] || fail "--add-windows called security"
grep -q 'workflow run' "$t/rec/gh.argv" || fail "--add-windows did not reach the Windows build start"
ok "AC3: --add-windows does not call security"
echo "release.check: all ok"
