#!/usr/bin/env bash
# Is a crash-orphaned bridge reaped on the next launch, even when it runs from another path?
#
# An AppImage mounts at a new /tmp/.mount_* path on every launch, so the orphan of a crashed
# run keeps executing from the old mount and holds port 8181. When reapStale compared the
# orphan with today's binary path it never matched, and every later launch failed to bind.
# This plants an orphan bridge at a different path, launches the app from source, and checks:
#   1. a pidfile naming the orphan and its path    -> the orphan is reaped, a new bridge binds
#   2. an old-format pidfile (pid only)             -> not reaped, since the paths differ;
#                                                      the control that proves 1 can fail
#   3. a pidfile whose pid is not that executable   -> left alone (pid reuse)
# It uses a throwaway profile, so a real Onshape session is untouched.
set -uo pipefail

cd "$(dirname "$0")/.."
source scripts/env-repair.sh

DIR="$PWD/dist/smoke-bridge-reap"
PROFILE="$DIR/profile"
OLD_MOUNT_BIN="$DIR/old-mount/resources/bridge/spacemouse-bridge"
ELECTRON_BIN=$(node -p "require('electron')")
rm -rf "$DIR"
mkdir -p "$PROFILE" "$(dirname "$OLD_MOUNT_BIN")"
cp resources/bridge/spacemouse-bridge "$OLD_MOUNT_BIN"

if ss -ltn 2>/dev/null | grep -q '127.51.68.120:8181 '; then
  echo "FAIL: the bridge port is already in use; quit ShapeShell first" >&2
  exit 1
fi

fail=0
pass() { echo "PASS: $1"; }
flunk() { echo "FAIL: $1"; fail=1; }
alive() { kill -0 "$1" 2>/dev/null; }
listener() { ss -ltnp 2>/dev/null | grep '127.51.68.120:8181 ' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2; }

plant() { # executable -> pid of a detached process running it
  setsid "$@" >"$DIR/planted.log" 2>&1 </dev/null &
  echo $!
}
launch() { # name
  "$ELECTRON_BIN" . --user-data-dir="$PROFILE" >"$DIR/$1.log" 2>&1 &
  app=$!
  for _ in $(seq 1 20); do sleep 1; grep -q '\[bridge\] started' "$DIR/$1.log" && break; done
  sleep 3
}
quit() {
  kill -TERM "$app" 2>/dev/null
  for _ in $(seq 1 10); do sleep 1; alive "$app" || return; done
  kill -9 "$app" 2>/dev/null
}
orphan_args=(-no-auto-trust -cert-dir "$PROFILE/bridge-certs" -host 127.51.68.120 -port 8181)

# 1. The pidfile names the orphan and the path it was spawned from.
orphan=$(plant "$OLD_MOUNT_BIN" "${orphan_args[@]}"); sleep 2
[ "$(listener)" = "$orphan" ] || flunk "case 1: the planted orphan did not take the port"
printf '%s\n%s\n' "$orphan" "$OLD_MOUNT_BIN" > "$PROFILE/bridge.pid"
launch reap
if grep -q "reaping orphaned bridge pid=$orphan" "$DIR/reap.log" && ! alive "$orphan"; then
  pass "case 1: an orphan running from another path is reaped"
else
  flunk "case 1: the orphan was not reaped"
fi
new=$(listener)
if [ -n "$new" ] && [ "$(readlink "/proc/$new/exe")" = "$PWD/resources/bridge/spacemouse-bridge" ]; then
  pass "case 1: the new bridge holds the port"
else
  flunk "case 1: the new bridge does not hold the port"
fi
quit
[ -z "$(listener)" ] && [ ! -e "$PROFILE/bridge.pid" ] && pass "case 1: quitting releases the port and the pidfile" \
  || flunk "case 1: the port or pidfile outlived the app"
kill -9 "$orphan" 2>/dev/null; sleep 1 # only still alive if case 1 failed

# 2. Control: the old pid-only format cannot vouch for a different path.
orphan=$(plant "$OLD_MOUNT_BIN" "${orphan_args[@]}"); sleep 2
printf '%s' "$orphan" > "$PROFILE/bridge.pid"
launch control
if alive "$orphan" && ! grep -q 'reaping orphaned' "$DIR/control.log"; then
  pass "case 2 (control): a pid-only pidfile for another path is not reaped"
else
  flunk "case 2 (control): the orphan was reaped without a recorded path"
fi
quit
kill -9 "$orphan" 2>/dev/null; sleep 1

# 3. A recycled pid: the pidfile's process is not the recorded executable.
other=$(plant sleep 300)
printf '%s\n%s\n' "$other" "$OLD_MOUNT_BIN" > "$PROFILE/bridge.pid"
launch reuse
alive "$other" && pass "case 3: an unrelated process with the recorded pid is left alone" \
  || flunk "case 3: an unrelated process was killed"
quit
kill -9 "$other" 2>/dev/null

if [ "$fail" -ne 0 ]; then
  echo "--- logs in $DIR ---"
  exit 1
fi
echo "BRIDGE REAP SMOKE: PASS"
