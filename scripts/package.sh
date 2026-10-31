#!/usr/bin/env bash
# Build a distributable. Pass --dir for an unpacked build (fast, for testing).
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/env-repair.sh

# resources/bridge/ is gitignored and built on demand, so a clean checkout would
# otherwise produce a package with no SpaceMouse support and no warning.
if [ ! -x resources/bridge/spacemouse-bridge ]; then
  echo "Bridge binary missing — building it first."
  bash scripts/fetch-bridge.sh
fi

# Two kinds of shell can't make FUSE mounts, so flatpak-builder's rofiles-fuse step fails
# with "Failure spawning rofiles-fuse": one confined as snap.code.code (a VS Code snap
# terminal), to which AppArmor won't let fusermount3 pass the FUSE fd, and one running
# with no_new_privs (a Claude desktop app session, for one), where the setuid fusermount3
# never becomes root and reports "mount failed: Operation not permitted". A normal
# terminal is unaffected, so only then disable it. It merely guards hardlinked build
# files, and this build only copies prebuilt ones.
if grep -q 'snap\.code\.code' /proc/self/attr/current 2>/dev/null \
    || grep -q -E '^NoNewPrivs:[[:space:]]+1$' /proc/self/status; then
  shim="$(mktemp -d)"
  trap 'rm -rf "$shim"' EXIT
  printf '#!/usr/bin/env bash\nexec %q --disable-rofiles-fuse "$@"\n' \
    "$(command -v flatpak-builder)" > "$shim/flatpak-builder"
  chmod +x "$shim/flatpak-builder"
  export PATH="$shim:$PATH"
fi

npx electron-builder "$@"
