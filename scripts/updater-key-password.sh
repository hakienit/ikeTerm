#!/usr/bin/env bash
# Puts a password on the updater signing key without changing the key (IKE-290, H6; design in docs/h6-release-integrity-spec.md 8.1).
# Run by the OWNER in their own Terminal, never by an agent: it asks for the password on the keyboard.
#   bash scripts/updater-key-password.sh --rehearse   throwaway key, throwaway keychain item, same code. Run this first.
#   bash scripts/updater-key-password.sh              the real key (~/.tauri/iketerm.key); the old file is kept as a backup
#   bash scripts/updater-key-password.sh --finish     after the GitHub secrets and the Windows build are green: checks the
#                                                     password, deletes the backup, searches this Mac for copies of the old key
# Needs: macOS, Homebrew minisign (brew install minisign), the repo's node_modules, cargo with minisign-verify 0.3.0 in its registry.
# Prints only the name of a step and pass or fail. Never prints a password or key. No xtrace. Values go through the keyboard
# (read -s, security -w, minisign -C) or through environment and stdout, never through argv.
set -euo pipefail
umask 077
case $- in *x*) echo "FAIL: xtrace is on and would print the password" >&2; exit 1;; esac
cd "$(dirname "$0")/.."
# p, typed and kc hold the password below: a name the caller exported would stay exported and reach every child process.
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD p typed kc
export PATH="$HOME/.cargo/bin:$PATH"

S=/usr/bin/security
login="$HOME/Library/Keychains/login.keychain-db"
acct=iketerm.key
kdf_file="$HOME/.tauri/.h6-rehearsal-kdf"
key="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/iketerm.key}"
# The Tauri CLI reads these too: the script passes the key and the password itself, per call.
unset TAURI_SIGNING_PRIVATE_KEY_PATH TAURI_PRIVATE_KEY TAURI_PRIVATE_KEY_PATH TAURI_PRIVATE_KEY_PASSWORD TAURI_KEY_PASSWORD
svc=ikeTerm-updater-key
mode=real
case "${1:-}" in
  --rehearse) mode=rehearse;;
  --finish) mode=finish;;
  "") ;;
  *) echo "usage: $0 [--rehearse | --finish]" >&2; exit 2;;
esac

pass() { echo "pass: $*"; }
die() { echo "FAIL: $*" >&2; exit 1; }

# State for cleanup. The trap is the only place that deletes things after a failure.
w= M= swapped=0 verified=0 backup_made=0 item_added=0 tmp_made=0 backup=
cleanup() {
  local rc=$?
  trap - EXIT
  trap '' INT TERM HUP # a second Ctrl-C must not cut the rollback short
  # The swap happened but the new key did not pass the check: put the old file back.
  if [ "$swapped" = 1 ] && [ "$verified" != 1 ] && [ -f "$backup" ]; then
    if mv -f "$backup" "$key"; then
      backup_made=0 swapped=0
      echo "rolled back: the original key file is back in place" >&2
    else
      echo "ROLLBACK FAILED: $key may hold the new key. The old key is $backup and the password is in keychain item $svc: both are kept. Fix by hand." >&2
    fi
  fi
  # The keychain item stays after a verified real run, and after any swap that is not rolled back.
  if [ "$item_added" = 1 ] && { [ "$mode" = rehearse ] || { [ "$verified" != 1 ] && [ "$swapped" != 1 ]; }; }; then
    "$S" delete-generic-password -s "$svc" -a "$acct" "$login" >/dev/null 2>&1 || echo "could not remove keychain item $svc: remove it by hand" >&2
  fi
  # A failure before the swap: the backup is only a spare copy of an unprotected key. After a swap it is never deleted here.
  if [ "$backup_made" = 1 ] && [ "$verified" != 1 ] && [ "$swapped" != 1 ]; then rm -f "$backup"; fi
  if [ "$tmp_made" = 1 ]; then rm -f "$key.tmp"; fi
  if [ -n "$w" ]; then rm -rf "$w"; fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

[ "$(uname -s)" = Darwin ] || die "macOS only (login keychain)"

# minisign by absolute path, from Homebrew's own prefix only, not writable by group or others, and it must know -C.
find_minisign() {
  local p perm help
  for p in /opt/homebrew /usr/local; do
    if [ -x "$p/bin/minisign" ]; then M="$p/bin/minisign"; break; fi
  done
  [ -n "$M" ] || die "minisign is not installed. Run: brew install minisign   then run this script again."
  perm=$(/usr/bin/stat -L -f %Lp "$M")
  (( (8#$perm & 8#022) == 0 )) || die "$M is writable by group or others"
  help=$("$M" -h 2>&1 || true)
  grep -qE '(^|[[:space:]])-C([[:space:]]|$)' <<<"$help" || die "this minisign has no -C option (change password); upgrade it with brew"
}

need_tty() { [ -t 0 ] || die "run this in your own Terminal: it asks for the password on the keyboard"; }

item_exists() { "$S" find-generic-password -s "$1" -a "$acct" "$login" >/dev/null 2>&1; }

# ---- helpers on keys and signatures (headers only, never the secret part) ----

# The KDF of a Tauri key file: bytes 3-4 of the secret key line of the decoded minisign text. Prints Sc, none or other:<hex>.
kdf_of() {
  local hex
  hex=$(base64 -D -i "$1" | sed -n 2p | cut -c1-8 | base64 -D | od -An -tx1 -N6 | tr -d ' \n')
  [ "${#hex}" = 12 ] || die "cannot read the header of $1"
  case "${hex:4:4}" in 5363) echo Sc;; 0000) echo none;; *) echo "other:${hex:4:4}";; esac
}

# The key id of a decoded minisign signature text: bytes 3 to 10 of its signature line.
keyid_of() { sed -n 2p "$1" | cut -c1-16 | base64 -D | od -An -tx1 -N10 | tr -d ' \n' | cut -c5-20; }

decode() { base64 -D -i "$1" -o "$2"; }

# The public key the app trusts, never the .pub beside the key.
app_pubkey() { /usr/bin/python3 -c 'import json;print(json.load(open("src-tauri/tauri.conf.json"))["plugins"]["updater"]["pubkey"])' | tr -d '\n' > "$w/pub.b64"; }

# The verifier repeats verify_signature of tauri-plugin-updater 2.14.0: PublicKey::decode, Signature::decode, verify(.., true).
build_verifier() {
  mkdir -p "$w/verify/src"
  cat > "$w/verify/Cargo.toml" <<'EOF'
[package]
name = "verify"
version = "0.0.0"
edition = "2021"

[dependencies]
minisign-verify = "=0.3.0"

[workspace]
EOF
  cat > "$w/verify/src/main.rs" <<'EOF'
use minisign_verify::{PublicKey, Signature};
use std::fs;

fn run(a: &[String]) -> Result<(), Box<dyn std::error::Error>> {
    let pk = PublicKey::decode(&fs::read_to_string(&a[1])?)?;
    let sig = Signature::decode(&fs::read_to_string(&a[2])?)?;
    pk.verify(&fs::read(&a[3])?, &sig, true)?;
    Ok(())
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    std::process::exit(if a.len() == 4 && run(&a).is_ok() { 0 } else { 1 });
}
EOF
  if ! (cd "$w/verify" && cargo build --offline --release -q) >"$w/cargo.log" 2>&1; then
    tail -n 5 "$w/cargo.log" >&2
    die "cannot build the verifier offline (minisign-verify 0.3.0 must be in the local cargo registry)"
  fi
  pass "verifier built"
}

# vtxt <decoded signature text>: the updater's own check of $w/probe against the public key.
vtxt() { "$w/verify/target/release/verify" "$w/pub.txt" "$1" "$w/probe"; }

# sign <key file> <password>: signs $w/probe with the Tauri CLI. The password is only in the environment of that process.
# A new session (perl setsid) has no controlling terminal, so a prompt fails instead of waiting for the keyboard.
sign() {
  rm -f "$w/probe.sig"
  TAURI_SIGNING_PRIVATE_KEY="$(cat "$1")" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$2" \
    /usr/bin/perl -MPOSIX -e 'POSIX::setsid() or die; exec @ARGV or die' -- \
    npx --no-install tauri signer sign "$w/probe" </dev/null >/dev/null 2>&1
}

# check <key file>: AC4's pass conditions for a key protected with the keychain password of $svc.
check() {
  local p
  p=$("$S" find-generic-password -s "$svc" -a "$acct" -w "$login" 2>/dev/null) || p=
  [ -n "$p" ] || die "keychain item $svc has no password"
  [ "$mode" = rehearse ] || [ "${#p}" -ge 20 ] || die "the password in the keychain is shorter than 20 characters (a cut-off paste?)"
  if sign "$1" ""; then die "the key signs with an EMPTY password"; fi
  [ ! -e "$w/probe.sig" ] || die "a refused empty password left a .sig"
  pass "empty password refused, no .sig"
  if sign "$1" "${p}x"; then die "the key signs with a WRONG password"; fi
  [ ! -e "$w/probe.sig" ] || die "a refused wrong password left a .sig"
  pass "wrong password refused, no .sig"
  sign "$1" "$p" || die "the key does not sign with the keychain password"
  unset p
  [ -f "$w/probe.sig" ] || die "no .sig written with the keychain password"
  decode "$w/probe.sig" "$w/new.txt"
  vtxt "$w/new.txt" || die "the new signature does not verify against the app public key"
  pass "keychain password signs; the signature verifies the way the updater verifies"
  [ "$(keyid_of "$w/new.txt")" = "$(keyid_of "$w/old.txt")" ] || die "the key id of the new signature differs from the old key's"
  pass "same key id as the old key"
  vtxt "$w/old.txt" || die "a signature made before no longer verifies"
  pass "a signature made before still verifies"
}

# ---- --finish ----
finish_run() {
  local typed kc hits p ans n
  need_tty
  backup="$key.h6-backup"
  [ -f "$backup" ] || die "no backup at $backup: nothing to finish"
  [ -f "$key" ] || die "no key file at $key: the backup is kept"
  ! cmp -s "$key" "$backup" || die "the key file is still the old one: run the real step first"
  # 1. password re-check, in process, never printed
  read -rsp "Type the updater key password from your password manager: " typed </dev/tty || die "no input"
  echo
  kc=$("$S" find-generic-password -s "$svc" -a "$acct" -w "$login" 2>/dev/null) || kc=
  [ -n "$kc" ] || die "no keychain item $svc"
  if [[ "$typed" == "$kc" ]]; then
    unset typed kc
    echo "match"
  else
    unset typed kc
    echo "differs"
    die "the backup is kept. The keychain holds the password the key was made with: correct the password manager entry, never the keychain item, then run --finish again"
  fi
  # 2. the key that stays must open with that password and be the key the app trusts, before the only other copy goes
  w=$(mktemp -d "${TMPDIR:-/tmp}/ikeTerm-h6.XXXXXX")
  printf 'ikeTerm h6 probe\n' > "$w/probe"
  app_pubkey
  decode "$w/pub.b64" "$w/pub.txt" || die "the public key is not base64"
  build_verifier
  sign "$backup" "" || die "the backup does not sign with an empty password: it is not the old key. Nothing was deleted"
  decode "$w/probe.sig" "$w/old.txt"
  check "$key"
  # 3. patterns, in a 0600 file, never on argv: two 32-character slices (no '/') of each encoding of the old key
  pick='{ s = $0; n = length(s); for (st = int(n / 2); st <= n - 31; st++) { x = substr(s, st, 32); if (x !~ /\//) { print x; break } }
         for (st = int(n / 4); st <= n - 31; st++) { x = substr(s, st, 32); if (x !~ /\//) { print x; break } } }'
  tr -d '\n' < "$backup" > "$w/old-oneline"
  { awk "$pick" < "$w/old-oneline"; base64 -D -i "$backup" | sed -n 2p | awk "$pick"; } | awk 'length($0) == 32' > "$w/patterns"
  n=$(wc -l < "$w/patterns" | tr -d ' ')
  [ "$n" -ge 4 ] || die "could not make search patterns from the backup; the backup is kept"
  pass "search patterns ready ($n)"
  # 4. copies, whole or inside larger files; paths only. The backup stays until the search and the prompts are done, so an
  #    interrupted --finish can be run again (patterns are rebuilt from the backup). A search that stops early keeps it too.
  echo "Searching $HOME and ${TMPDIR:-/tmp} for copies of the old key (this can take minutes)..."
  /usr/bin/python3 -I scripts/find-copies.py "$w/patterns" "$w/skipped" "$w" "$backup" -- "$HOME" "${TMPDIR:-/tmp}" > "$w/hits" ||
    die "the search did not finish: the backup is kept, run --finish again"
  hits=$(wc -l < "$w/hits" | tr -d ' ')
  echo "copies found: $hits"
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    if tr -d '\n' < "$p" 2>/dev/null | cmp -s - "$w/old-oneline"; then
      read -rp "$p is the old key alone. Delete it? [y/N] " ans </dev/tty || ans=
      if [ "$ans" = y ]; then rm -f "$p" && echo "deleted: $p"; else echo "kept: $p"; fi
    else
      echo "holds the old key inside a larger file, clean it by hand: $p"
    fi
  done < "$w/hits"
  n=$(wc -l < "$w/skipped" | tr -d ' ')
  echo "not searched: $n"
  LC_ALL=C sort "$w/skipped" | head -n 20 || true # what macOS refused comes first; head closes the pipe early
  # 5. delete the backup, last, and only when the owner has read the lists above
  read -rp "Delete the backup of the old key now? [y/N] " ans </dev/tty || ans=
  [ "$ans" = y ] || die "the backup is kept: run --finish again when you are ready"
  rm -f "$backup" "$key.tmp"
  pass "backup deleted"
  # 6. what the owner must handle alone
  echo "Time Machine: local snapshots and backup disks may still hold the old file until they expire; deleting them is your call."
  /usr/bin/tmutil listlocalsnapshots / 2>&1 | head -n 10 || true
  /usr/bin/tmutil destinationinfo 2>&1 | head -n 10 || true
  rm -f "$kdf_file"
  echo "Not covered: copies on other machines or in anything that read the old GitHub secret still sign updates until the key is rotated."
}

# ---- --rehearse and the real run ----
reencrypt_run() {
  local gen_help dk
  find_minisign
  need_tty
  dk=$("$S" default-keychain)
  case "$dk" in *"/Library/Keychains/login.keychain-db"*) ;; *) die "the default keychain is not the login keychain";; esac
  w=$(mktemp -d "${TMPDIR:-/tmp}/ikeTerm-h6.XXXXXX")
  printf 'ikeTerm h6 probe\n' > "$w/probe"

  if [ "$mode" = rehearse ]; then
    svc="ikeTerm-updater-key-rehearsal-$(date +%s)-$$"
    key="$w/rehearsal.key"
    gen_help=$(npx --no-install tauri signer generate --help 2>&1) || die "cannot run the Tauri CLI: run npm install"
    for f in --write-keys --password; do
      [[ "$gen_help" == *"$f"* ]] || die "tauri signer generate has no $f; read its --help and ask the architect"
    done
    if [[ "$gen_help" == *"--ci"* ]]; then
      npx --no-install tauri signer generate --ci --write-keys "$key" --password "" >/dev/null 2>&1 || die "cannot make the throwaway key"
    else
      npx --no-install tauri signer generate --write-keys "$key" --password "" >/dev/null 2>&1 || die "cannot make the throwaway key"
    fi
    [ -f "$key" ] && [ -f "$key.pub" ] || die "the throwaway key was not written"
    tr -d '\n' < "$key.pub" > "$w/pub.b64"
    backup="$key.h6-backup"
    pass "throwaway key made (empty password)"
  else
    [ "$(basename "$key")" = iketerm.key ] && [ "$(dirname "$key")" = "$HOME/.tauri" ] || die "the key must be ~/.tauri/iketerm.key (a folder the sandbox denies)"
    backup="$key.h6-backup"
    [ ! -e "$backup" ] || die "$backup is left from an earlier run: compare it with the key and remove one yourself, then run again"
    [ -f "$key" ] && [ -f "$key.pub" ] || die "the key file or its .pub is missing"
    [ -f "$kdf_file" ] || die "run --rehearse first (it records the KDF of a Tauri key)"
    ! item_exists "$svc" || die "keychain item $svc already exists: a working password is never overwritten"
    app_pubkey
  fi
  ! item_exists "$svc" || die "keychain item $svc already exists"
  decode "$w/pub.b64" "$w/pub.txt" || die "the public key is not base64"
  build_verifier

  # Step 1: right kind of key, right key.
  local kdf
  kdf=$(kdf_of "$key")
  if [ "$mode" = rehearse ]; then
    pass "KDF of a Tauri key with an empty password: $kdf"
  else
    [ "$kdf" = "$(cat "$kdf_file")" ] || die "the KDF of the key ($kdf) differs from the throwaway key's ($(cat "$kdf_file")): stop, nothing was touched"
    pass "KDF of the key equals the throwaway key's ($kdf)"
  fi
  sign "$key" "" || die "the key does not sign with an empty password: nothing was touched"
  decode "$w/probe.sig" "$w/old.txt"
  vtxt "$w/old.txt" || die "a signature of this key does not verify against the app public key: this is not the key the app trusts"
  pass "the key signs with an empty password and verifies against the app public key"

  # Step 2: backup. Outside the repo, in a folder the sandbox denies. Kept until --finish.
  backup_made=1 # before the copy: an interrupt must not leave a backup that blocks the next run
  cp -p "$key" "$backup"
  chmod 600 "$backup"
  pass "backup made"

  # Step 3: decode.
  decode "$key" "$w/sk"

  # Step 4: the password into the login keychain. security asks twice on the keyboard; the value is never on argv.
  if [ "$mode" = rehearse ]; then
    echo "Step 4 (rehearsal): type ANY throwaway password twice. It is not used again."
  else
    echo "Step 4: paste the password from your password manager twice (20 or more random characters, saved there first)."
  fi
  "$S" add-generic-password -s "$svc" -a "$acct" -l "ikeTerm updater key password" -w || die "the keychain item was not added"
  item_added=1
  pass "keychain item added"

  # Step 5: re-encrypt. Enter at the current password prompt, then the SAME password twice.
  echo "Step 5: at 'current password' press Enter (empty). Then type the same password as in step 4, twice."
  "$M" -C -s "$w/sk" || die "minisign could not change the password"
  base64 -i "$w/sk" | tr -d '\n' > "$w/key.new"
  [ -s "$w/key.new" ] || die "the re-encrypted key is empty"
  pass "key re-encrypted"

  # Step 6: verify the new key before anything is replaced.
  check "$w/key.new"

  # Step 7: swap, then verify the file as release.sh reads it. A failure after the swap rolls back in the trap.
  tmp_made=1
  cp "$w/key.new" "$key.tmp"
  chmod 600 "$key.tmp"
  swapped=1
  mv -f "$key.tmp" "$key"
  check "$key"
  verified=1
  pass "key file replaced and verified"

  if [ "$mode" = rehearse ]; then
    mkdir -p "$HOME/.tauri"
    printf '%s\n' "$kdf" > "$kdf_file"
    echo "Rehearsal passed. Recorded the KDF name ($kdf) in $kdf_file. Now run the real step."
  else
    cat <<EOF
Done. The key file is protected; the backup of the old file stays until --finish. Next, in this order:
  1. GitHub, hakienit/ikeTerm, Settings, Environments, release, Environment secrets: add TAURI_SIGNING_PRIVATE_KEY with the new key
     file (pbcopy < ~/.tauri/iketerm.key, paste, then pbcopy < /dev/null) and TAURI_SIGNING_PRIVATE_KEY_PASSWORD from your password manager.
  2. Settings, Secrets and variables, Actions: delete the repository secret TAURI_SIGNING_PRIVATE_KEY (it is the old key).
  3. Tell the EM: it checks the secret lists, starts the windows-build run; you approve it on its page.
  4. When that run is green: bash scripts/updater-key-password.sh --finish
EOF
  fi
}

if [ "$mode" = finish ]; then finish_run; else reencrypt_run; fi
