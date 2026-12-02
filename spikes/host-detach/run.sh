#!/usr/bin/env bash
# W0 spike driver: start a detached host from a parent that then exits, and check the host and its PTY child kept running.
# usage: run.sh <path to host-spike binary>
set -euo pipefail
BIN="$1"
BASE="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/host-spike-$$"
mkdir -p "$BASE"
fail=0

run_case() { # name, parent flags
  local name="$1"; shift
  local dir="$BASE/$name"
  echo "== case: $name"
  "$BIN" parent "$@" "$dir"          # returns when the host reported output; then the parent process is gone
  sleep 1
  "$BIN" check "$dir" || fail=1
  # leave nothing behind: the host stops itself after 25 s
  for _ in $(seq 1 60); do [ -f "$dir/host.done" ] && break; sleep 1; done
  [ -f "$dir/host.done" ] || { echo "case $name: host did not stop by itself"; fail=1; }
}

run_case plain
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) run_case job --job ;;
esac
exit $fail
