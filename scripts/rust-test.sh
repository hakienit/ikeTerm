#!/bin/sh
# cargo test with a temporary folder of its own, removed when the run is green: the tests leave hundreds of folders (IKE-466).
# Usage: scripts/rust-test.sh --lib <name> (what cargo test takes). For macOS and Linux; CI throws its machine away.
# The folder of a red or killed run is kept to look at, and removed by a run a day later.
find /var/tmp/ -maxdepth 1 -type d -name 'ikt??????' -user "$(id -un)" -mtime +0 -exec rm -rf {} + 2>/dev/null
# short, since a host has its socket in there, and not under /tmp, which tests use as a working folder
tmp=$(mktemp -d /var/tmp/iktXXXXXX) || exit 1
# left as it is: on macOS /var is a link, as in the temporary folder of CI, and a test must hold there (IKE-514)
TMPDIR=$tmp cargo test --manifest-path "$(dirname "$0")/../src-tauri/Cargo.toml" "$@"
code=$?
if [ "$code" = 0 ]; then rm -rf "$tmp"; else echo "kept to look at: $tmp" >&2; fi
exit "$code"
