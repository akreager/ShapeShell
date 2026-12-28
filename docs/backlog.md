# Backlog

Work that is wanted but not scheduled. 0.4.0 is already chosen: [removing a listed extension and telling the user](extensions-plan.md#040-removing-a-listed-extension-and-telling-the-user).

## The rest of the SpaceMouse panel

*Requested 2026-10-31.* A settings window for the 3D mouse, ideally a reimplementation of the Windows 3Dconnexion driver's panel: calibration, a global speed, a speed for each of the six axes, axis reversal, button mapping, and the like.

**Built 2026-12-27**, after the owner asked for one like the 3Dconnexion dialog in Creality Print: [SpaceMouse…](../CLAUDE.md#spacemouse-sensitivity) in the menu sets the three speeds, two dead zones, a Y/Z swap and an inversion for each axis, and applies them at once. Bridge patch 0002 carries what that needed.

**Still wanted:** calibration from the panel, a speed for each single axis, `curve`, `navMode` and turning axes off, and button mapping. The rest of this section is the 2026-10-31 survey, kept for those; its rows on axis reversal and on settings needing a restart no longer hold.

**What the bridge exposed then.** Tuning lives in the bridge's own `~/.config/spacemouse-bridge/config.json` (see [SpaceMouse sensitivity](../CLAUDE.md#spacemouse-sensitivity)), which the Flatpak can already write. From the pinned commit's `-h` and `-show-config` (2026-10-31):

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

Settings were read only when the bridge started, so a change applied on the next launch.

**So most of the panel is bridge work.** Per-axis speed and reversal, applying a change without a restart, a calibration that a GUI can drive, and button actions beyond those five (Onshape's own commands, or keystrokes) all need changes to `kchellappan/spacemouse_linux_ws`, made upstream or in a fork. A fork would reopen the locked Bridge decision. The [runaway fix](../CLAUDE.md#the-model-ran-away-after-the-puck-was-let-go--fixed-by-a-patch-on-the-bridge) was the first such change, carried as a patch on the pin in `scripts/bridge-patches/` rather than a fork; small changes can go the same way.

**Measure first**, for a calibration in the panel and button mapping:

- whether a second spacenavd client, for live axis meters while calibrating, receives events alongside the bridge;
- how many buttons the device reports, so the panel shows the device's own.
