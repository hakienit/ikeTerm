# shellcheck shell=bash
# Sourced by the workflows that try the fence of a check on Linux (IKE-412): ci.yml and real-app-e2e.yml on x86_64,
# fence-arm64.yml on arm64.

# The real tests, once, in the state the machine is in. `check_fence IKT_FENCE_MUST=1`: a machine that cannot fence is a failure, not a
# skip. A filter that matches no test is green, so the number that passed is looked for: a new test means a new number here.
check_fence() {
  local r=0
  env "$@" timeout -k 5 300 cargo test --manifest-path src-tauri/Cargo.toml --lib -- --ignored --nocapture fence_linux_ carrier_ > check-fence.log 2>&1 || r=$?
  cat check-fence.log
  [ "$r" = 0 ] && grep -q "^test result: ok. 7 passed" check-fence.log
}

# The machine as its owner should set it up: the system's limit on, the profile for bubblewrap loaded. Ubuntu 26.04 brings the profile
# with `apparmor`; 24.04 keeps it among the extra ones.
load_bwrap_profile() {
  [ "$(sysctl -n kernel.apparmor_restrict_unprivileged_userns)" = 1 ] || return 1
  if [ ! -f /etc/apparmor.d/bwrap-userns-restrict ]; then
    sudo apt-get install -y apparmor-profiles &&
      sudo cp /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/ || return 1
  fi
  sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
}

# The limit off. The sysctl alone is not enough: the profile puts what runs inside bubblewrap in `unpriv_bwrap`, which refuses the nested
# namespace of a run's fence.
open_user_namespaces() {
  sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0 || return 1
  if [ -f /etc/apparmor.d/bwrap-userns-restrict ]; then sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict; fi
}
