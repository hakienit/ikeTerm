#!/bin/bash
# Makes the code-signing certificate "ikeTerm Local Signing" once, in the login keychain (IKE-356, docs/macos-signing-spec.md D1).
# The owner runs it by hand, never an agent: macOS may ask for the login keychain. The private key is made in a private temp folder,
# imported as not exportable and usable by codesign alone, and the folder is removed on every exit. Nothing secret is printed.
# Then commit the printed SHA-1 (public) as scripts/mac-signing.sha1.
set -euo pipefail
case $- in *x*) echo "refusing to run with xtrace on: it would print the key's path and commands" >&2; exit 1 ;; esac
[ "$(uname)" = Darwin ] || { echo "macOS only" >&2; exit 1; }

name="ikeTerm Local Signing"
login="$HOME/Library/Keychains/login.keychain-db"
[ -f "$login" ] || { echo "no login keychain at $login" >&2; exit 1; }

# Two certificates of the same name make codesign answer "ambiguous", and a new one changes what macOS remembers grants by.
# With -a, `security find-certificate` exits 0 even when nothing matches, so the guard reads the SHA-1 lines instead.
existing=$(/usr/bin/security find-certificate -a -c "$name" -Z "$login" 2>/dev/null | grep '^SHA-1' || true)
if [ -n "$existing" ]; then
  echo "a certificate named \"$name\" is already in the login keychain; this script makes only the first one" >&2
  echo "$existing" >&2
  exit 1
fi

umask 077
unset OPENSSL_CONF
work=$(mktemp -d "${TMPDIR:-/tmp}/iketerm-sign.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM HUP

cat >"$work/req.cnf" <<EOF
[req]
distinguished_name = dn
prompt = no
x509_extensions = ext
[dn]
CN = $name
[ext]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
subjectKeyIdentifier = hash
EOF

# The system LibreSSL by absolute path: a Homebrew OpenSSL 3 key often fails `security import`.
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 7300 -config "$work/req.cnf" \
  -keyout "$work/key.pem" -out "$work/cert.pem" 2>"$work/openssl.err" || { cat "$work/openssl.err" >&2; exit 1; }
# The PKCS#1 form ("RSA PRIVATE KEY") is the one `security import` is known to take; the file is rewritten in place, nothing printed.
/usr/bin/openssl rsa -in "$work/key.pem" -out "$work/key.pem" 2>"$work/openssl.err" || { cat "$work/openssl.err" >&2; exit 1; }

# Key and certificate in one file, one import, so they land as one identity. -x: the key cannot be exported. -T: codesign may use it
# without asking.
cat "$work/key.pem" "$work/cert.pem" >"$work/identity.pem"
rm -f "$work/key.pem"
if ! /usr/bin/security import "$work/identity.pem" -k "$login" -x -T /usr/bin/codesign >/dev/null; then
  echo "the import failed: in Keychain Access, delete every item named \"$name\" (certificate and private key), then run this again" >&2
  /usr/bin/security find-certificate -a -c "$name" -Z "$login" 2>/dev/null | grep '^SHA-1' >&2 || true
  exit 1
fi
rm -f "$work/identity.pem"

sha=$(/usr/bin/security find-certificate -a -c "$name" -Z "$login" | awk '/^SHA-1/ {print $3}')
[ "$(printf '%s\n' "$sha" | grep -c .)" = 1 ] || { echo "expected one certificate, found: $sha" >&2; exit 1; }

# Self-test: sign a copy of a system tool with the identity named by its hash, then read what macOS will remember it by.
cp /usr/bin/true "$work/true"
failed=0
if /usr/bin/codesign --force --sign "$sha" "$work/true" 2>"$work/sign.err"; then
  echo "self-test: codesign accepts the identity"
  /usr/bin/codesign -d -r- "$work/true" 2>&1 | grep designated || true
else
  echo "self-test: codesign refused the identity:" >&2
  cat "$work/sign.err" >&2
  echo "see docs/macos-signing-spec.md section 7, Q2 (trust for code signing only, user domain), then run the self-test again" >&2
  failed=1
fi

echo
echo "certificate SHA-1 (public): $sha"
echo "next: check in Keychain Access that the private key \"$name\" cannot be exported,"
echo "      then commit:  echo $sha > scripts/mac-signing.sha1"
if [ "$failed" = 1 ]; then
  echo "do not commit the SHA-1 or run dev:relaunch until the self-test passes" >&2
  exit 2
fi
