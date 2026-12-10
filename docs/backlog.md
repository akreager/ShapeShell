# Backlog

Work that is wanted but not scheduled. The next release is already chosen: [removing a listed extension and telling the user](extensions-plan.md#next-release-removing-a-listed-extension-and-telling-the-user).

## SpaceMouse settings panel

*Requested 2026-10-31.* A settings window for the 3D mouse, ideally a reimplementation of the Windows 3Dconnexion driver's panel: calibration, a global speed, a speed for each of the six axes, axis reversal, button mapping, and the like.

**What the bridge exposes today.** Tuning lives in the bridge's own `~/.config/spacemouse-bridge/config.json` (see [SpaceMouse sensitivity](../CLAUDE.md#spacemouse-sensitivity)), which the Flatpak can already write. From the pinned commit's `-h` and `-show-config` (2026-10-31):

| Wanted | In the bridge |
|---|---|
| Calibration | `-calibrate`, an interactive terminal walkthrough that identifies the axes and writes `fullScale`, `rotationFullScale` and `noiseFloor` |
| Global speed | nothing as such; a panel could scale the three speeds together |
| Per-axis speed | by group only: `panSpeed` (translation), `zoomSpeed` (orthographic zoom), `rotateSpeed` (all three rotations) |
| Axis reversal | none |
| Turning axes off | by group only: `enableTranslation`, `enableRotation`; and `dominantAxis` keeps only the strongest axis |
| Response | `curve`, `deadzone` |
| Navigation | `navMode`: `object` or `camera` |
| Buttons | `buttons`: index to `none`, `fit`, `menu`, `dominant-axis` or `rotation-lock` |

Settings are read when the bridge starts, so today a change applies on the next launch.

**So most of the panel is bridge work.** Per-axis speed and reversal, applying a change without a restart, a calibration that a GUI can drive, and button actions beyond those five (Onshape's own commands, or keystrokes) all need changes to `kchellappan/spacemouse_linux_ws`, made upstream or in a fork. A fork would reopen the locked Bridge decision. The [runaway fix](../CLAUDE.md#the-model-ran-away-after-the-puck-was-let-go--fixed-by-a-patch-on-the-bridge) was the first such change, carried as a patch on the pin in `scripts/bridge-patches/` rather than a fork; small changes can go the same way.

**ShapeShell's side.** A window like Manage Extensions, opened from the menu, that reads and writes the config file and restarts the bridge to apply a change. Measure first:

- whether Onshape reconnects on its own when the bridge restarts mid-session;
- whether a second spacenavd client, for live axis meters while calibrating, receives events alongside the bridge;
- how many buttons the device reports, so the panel shows the device's own.
