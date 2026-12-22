#!/usr/bin/env bash
# Check of the macOS signing gate in scripts/release.sh (IKE-356, docs/macos-signing-spec.md D4, AC4), and that the Windows installer is the
# one built for this release (IKE-360). macOS only, like the script.
# A copy of release.sh runs in a temporary repo and HOME, with stand-ins for git, gh and npm on PATH. release.sh names security and
# codesign by absolute path and takes no override, so the copy has those two paths replaced here. Nothing touches the real keychain, GitHub,
# a real key or this repo's build folder.
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
pin=0123456789ABCDEF0123456789ABCDEF01234567
other=FEDCBA9876543210FEDCBA9876543210FEDCBA98
mkdir -p "$t/bin" "$t/rec" "$t/tmp" "$t/home" "$t/repo/scripts" "$t/repo/src-tauri"
printf 'FAKEKEY-not-a-key' >"$t/home/key"
printf '{"version": "0.0.42"}' >"$t/repo/src-tauri/tauri.conf.json"
# lower case with a newline: the comparison must not depend on either
printf '%s\n' "$pin" | tr 'A-F' 'a-f' >"$t/repo/scripts/mac-signing.sha1"
for tool in security codesign; do
  grep -q "/usr/bin/$tool" "$src/release.sh" || { echo "FAIL: release.sh does not call /usr/bin/$tool"; exit 1; }
done
sed -e "s#/usr/bin/security#$t/bin/security#g" -e "s#/usr/bin/codesign#$t/bin/codesign#g" "$src/release.sh" >"$t/repo/scripts/release.sh"

# Every stand-in records its arguments in $T/rec; npm also its environment.
mk() {
  printf '#!/bin/bash\nprintf "%%s\\n" "$*" >>"$T/rec/%s"\n%s\n' "$1" "$2" >"$t/bin/$1"
  chmod +x "$t/bin/$1"
}
commit=abc1234def5678900000000000000000000000ab
# MOVED: from which call on someone else has committed (`npm`, or `watch`: the wait for Windows). DIRTY: the build left a changed file.
mk git 'after() { case "$1" in npm) [ -e "$T/rec/npm" ] ;; watch) grep -q "^run watch" "$T/rec/gh" ;; *) false ;; esac 2>/dev/null; }
case "$1" in
  rev-parse) if after "$MOVED"; then echo 9999999999999999999999999999999999999999; else echo "$COMMIT"; fi ;;
  status) [ -z "$DIRTY" ] || ! after npm || echo " M src-tauri/Cargo.lock" ;;
esac'
mk env 'exec /usr/bin/env "$@"'
mk mktemp 'exec /usr/bin/mktemp -d "$T/tmp/XXXXXX"' # macOS puts `mktemp -d` in the user's temp folder whatever TMPDIR says
mk gh 'case "$1 $2" in
  "release view") [ "$RELEASED" = yes ] || exit 1; echo "ikeTerm 0.0.42 for macOS, built from $BUILT. iketerm-host (the host alone)" ;;
  "run list") echo 4242 ;; # the ci run; for windows-build, a run that is not the one just started
  "workflow run") [ -z "$WINRUN" ] || echo "https://github.com/hakienit/ikeTerm/actions/runs/$WINRUN" ;;
  "run watch") # another build in the same checkout, after the gate
    b=src-tauri/target/release/bundle
    [ ! -d "$b" ] || for f in "$b"/macos/ikeTerm.app.tar.gz "$b"/macos/ikeTerm.app.tar.gz.sig "$b"/dmg/*.dmg; do echo swapped >"$f"; done ;;
  "release create" | "release upload")
    case "$2 $NOLATEST $*" in "upload yes "*latest.json*) exit 1 ;; esac
    for a in "$@"; do [ ! -f "$a" ] || cat "$a" >>"$T/rec/assets"; done ;;
  "run download")
    d=; p=; for a in "$@"; do [ "$p" = --dir ] && d=$a; p=$a; done
    mkdir -p "$d"; : >"$d/iketerm-host"
    case "$*" in *"--name windows "*) echo "installer of run $3" >"$d/ikeTerm_${WINVER}_x64-setup.exe"; echo sig >"$d/ikeTerm_${WINVER}_x64-setup.exe.sig"
      echo swapped >"$d/ikeTerm.app.tar.gz" ;; esac ;;
  "release download")
    d=; p=; for a in "$@"; do [ "$p" = --dir ] && d=$a; p=$a; done
    echo "{\"platforms\": {}}" >"$d/latest.json" ;;
esac'
# As the real one: exit 0 with no line when nothing matches. It also answers a find-generic-password call (the updater key password, IKE-290).
mk security 'case "$1" in
  find-certificate)
    [ "${@: -1}" = "$HOME/Library/Keychains/login.keychain-db" ] || { echo "not the login keychain" >&2; exit 1; }
    [ -z "$CERT" ] || echo "SHA-1 hash: $CERT" ;;
  *) echo not-a-password ;;
esac'
mk npm '/usr/bin/env >"$T/rec/npm.env"
b=src-tauri/target/release/bundle; mkdir -p "$b/macos/ikeTerm.app/Contents" "$b/dmg"
echo app >"$b/macos/ikeTerm.app/Contents/marker"
tar -czf "$b/macos/ikeTerm.app.tar.gz" -C "$b/macos" ikeTerm.app; echo sig >"$b/macos/ikeTerm.app.tar.gz.sig"
rm "$b/macos/ikeTerm.app/Contents/marker" # so only the app from the archive passes the codesign stand-in
: >"$b/dmg/ikeTerm_0.0.42_aarch64.dmg"'
mk codesign 'app="${@: -1}"
[ -f "$app/Contents/marker" ] || { echo "no app at $app" >&2; exit 1; }
case "$*" in
  "--verify --deep --strict "*) [ "$SIGN" != broken ] ;;
  *-r-*) case $SIGN in
      adhoc) echo "designated => cdhash H\"$OTHER\"" ;;
      cdhash) echo "designated => identifier \"vn.ikeha.iketerm\" and certificate leaf = H\"$PIN\" or cdhash H\"$OTHER\"" ;;
      other) echo "designated => identifier \"vn.ikeha.iketerm\" and certificate leaf = H\"$OTHER\"" ;;
      dev) echo "designated => identifier \"vn.ikeha.iketerm.dev\" and certificate leaf = H\"$PIN\"" ;;
      *) echo "designated => identifier \"vn.ikeha.iketerm\" and certificate leaf = H\"$(echo "$PIN" | tr A-F a-f)\"" ;;
    esac ;;
  *-dv*) [ "$SIGN" = noflags ] && exit 0
    [ "$SIGN" = runtime ] && f="0x10000(runtime)" || f="0x0(none)"
    echo "CodeDirectory v=20400 size=1 flags=$f hashes=1+2 location=embedded" >&2 ;;
esac'

fail() { echo "FAIL: $*"; echo "--- release.sh output:"; cat "$t/out"; exit 1; }
called() { [ -e "$t/rec/$1" ]; }
published() { grep -q '^release create' "$t/rec/gh" 2>/dev/null; }
# run <certificate in the keychain> <how the built app is signed> [release.sh arguments]: every APPLE_* name release.sh must drop is set.
run() {
  local cert=$1 sign=$2 released=no
  shift 2
  [ "${1:-}" != --add-windows ] || released=yes
  rm -rf "$t"/rec/* "$t/repo/src-tauri/target"
  rc=0
  env HOME="$t/home" T="$t" PATH="$t/bin:$PATH" CERT="$cert" SIGN="$sign" PIN="$pin" OTHER="$other" RELEASED="$released" \
    WINRUN="${winrun-777}" WINVER="${winver-0.0.42}" COMMIT="$commit" BUILT="${built-abc1234}" \
    MOVED="${moved-}" DIRTY="${dirty-}" NOLATEST="${nolatest-}" \
    TAURI_SIGNING_PRIVATE_KEY_PATH="$t/home/key" APPLE_SIGNING_IDENTITY=stray APPLE_CERTIFICATE=stray APPLE_CERTIFICATE_PASSWORD=stray \
    APPLE_ID=stray APPLE_PASSWORD=stray APPLE_TEAM_ID=stray APPLE_API_ISSUER=stray APPLE_API_KEY=stray APPLE_API_KEY_PATH=stray \
    bash ${trace:-} "$t/repo/scripts/release.sh" "$@" >"$t/out" 2>&1 || rc=$?
}

# A good build is published: without this, the cases below could pass because the script never gets that far.
run "$pin" good
[ "$rc" = 0 ] && published || fail "a correctly signed build must be published (exit $rc)"
! grep -aq swapped "$t/rec/assets" || fail "the published files are not the ones that were checked"
echo "ok: a correctly signed build is published, with the files that were checked"

# (a) no certificate, or another one of the same name: stop before any git, gh or npm call.
for cert in "" "$other"; do
  run "$cert" good
  [ "$rc" -ne 0 ] || fail "certificate '$cert': must exit non-zero"
  called security || fail "certificate '$cert': the keychain was not asked"
  for n in git gh npm; do ! called "$n" || fail "certificate '$cert': $n was called"; done
done
: >"$t/repo/scripts/mac-signing.sha1"
run "" good
[ "$rc" -ne 0 ] && ! called npm || fail "an empty scripts/mac-signing.sha1 must stop the release"
printf '%s\n' "$pin" | tr 'A-F' 'a-f' >"$t/repo/scripts/mac-signing.sha1"
echo "ok: (a) without the pinned certificate nothing is built or published"

# (b) the build gets the pinned identity and no other APPLE_ variable; the updater key is on no command line.
run "$pin" good
[ "$(grep '^APPLE_' "$t/rec/npm.env")" = "APPLE_SIGNING_IDENTITY=$pin" ] || fail "the build's APPLE_ variables: $(grep '^APPLE_' "$t/rec/npm.env")"
grep -qx 'TAURI_SIGNING_PRIVATE_KEY=FAKEKEY-not-a-key' "$t/rec/npm.env" || fail "the build does not get the updater key"
leaks=$(grep -rlF --exclude=npm.env FAKEKEY "$t/rec" "$t/out" || true)
[ -z "$leaks" ] || fail "the updater key is on a command line or in the output: $leaks"
trace=-x run "$pin" good
[ "$rc" -ne 0 ] && ! grep -q FAKEKEY "$t/out" || fail "xtrace must be refused: it prints the updater key"
echo "ok: (b) the build signs with the pinned identity only"

# (c) a build that is broken, ad hoc, signed by another certificate, another app, hardened or unreadable is not published.
for sign in broken adhoc cdhash other dev runtime noflags; do
  run "$pin" "$sign"
  called npm && called codesign || fail "$sign: the gate was not reached"
  [ "$rc" -ne 0 ] || fail "$sign: must exit non-zero"
  ! published || fail "$sign: was published"
  grep -q '^not published: ' "$t/out" || fail "$sign: stopped for another reason"
done
echo "ok: (c) a badly signed build is not published"

# (d) --add-windows builds nothing here, so it asks neither the keychain nor codesign.
run "" broken --add-windows
[ "$rc" = 0 ] && grep -q '^release upload' "$t/rec/gh" || fail "--add-windows must work without the certificate (exit $rc)"
for n in security codesign npm; do ! called "$n" || fail "--add-windows called $n"; done
echo "ok: (d) --add-windows asks neither the keychain nor codesign"

# (e) the Windows installer is the one of the run this release started, and carries its version; both ways of releasing.
for mode in "" --add-windows; do
  verb=create; [ -z "$mode" ] || verb=upload
  run "$pin" good $mode
  [ "$rc" = 0 ] && grep -aqx 'installer of run 777' "$t/rec/assets" || fail "'$mode': the installer of another run was published (exit $rc)"
  grep -q '^run watch 777 ' "$t/rec/gh" || fail "'$mode': another run was waited for"
  grep -q "^workflow run windows-build.yml .* ref=$commit\$" "$t/rec/gh" || fail "'$mode': the Windows build was not asked for this commit"
  winver=0.0.41 run "$pin" good $mode
  [ "$rc" -ne 0 ] && ! grep -q "^release $verb" "$t/rec/gh" || fail "'$mode': an installer of version 0.0.41 was published as 0.0.42"
  winrun= run "$pin" good $mode
  [ "$rc" -ne 0 ] && ! grep -q "^release $verb" "$t/rec/gh" || fail "'$mode': must stop when GitHub does not name the run it started"
  ! called npm && ! grep -q '^run watch' "$t/rec/gh" || fail "'$mode': must stop at once when the Windows run is not known"
done
for built in 9999999 ""; do
  run "$pin" good --add-windows
  [ "$rc" -ne 0 ] && ! grep -q '^workflow run' "$t/rec/gh" || fail "--add-windows: main is no longer the commit of the release ('$built'), it must stop"
done
unset built
echo "ok: (e) only the Windows installer built for this release is published"

# (f) the notes name the commit that was built, also when main moves on during the wait, and a checkout that changed under the build stops.
for mode in "" --add-windows; do
  moved=watch run "$pin" good $mode
  [ "$rc" = 0 ] && grep -q "built from $commit\." "$t/rec/gh" || fail "'$mode': the notes must name the commit that was built (exit $rc)"
done
built=$commit run "$pin" good --add-windows
[ "$rc" = 0 ] || fail "--add-windows must take the full commit in the notes (exit $rc)"
moved=npm run "$pin" good
[ "$rc" -ne 0 ] && called npm && ! published || fail "HEAD moved during the macOS build: must not be published"
dirty=yes run "$pin" good
[ "$rc" -ne 0 ] && called npm && ! published || fail "a file changed during the macOS build: must not be published"
echo "ok: (f) what is published is the commit the notes name"

# (g) --add-windows puts latest.json last and alone, and says how to put it back when its upload fails.
run "$pin" good --add-windows
uploads=$(grep '^release upload' "$t/rec/gh")
[ "$(grep -c latest.json <<<"$uploads")" = 1 ] && tail -1 <<<"$uploads" | grep -q latest.json && ! tail -1 <<<"$uploads" | grep -qE 'setup.exe|iketerm-host' \
  || fail "latest.json must be uploaded last and alone: $uploads"
nolatest=yes run "$pin" good --add-windows
[ "$rc" -ne 0 ] && grep -q "gh release upload v0.0.42 '.*/latest.json'" "$t/out" || fail "a failed upload of latest.json must say how to repeat it (exit $rc)"
echo "ok: (g) latest.json is replaced last"
echo "release-signing.check: all ok"
