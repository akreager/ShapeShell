# Measurements

The evidence behind conclusions stated in [CLAUDE.md](../CLAUDE.md): what was measured, when, and on what. CLAUDE.md says what each result means for the code; this file keeps the numbers. Milestone 1's raw JSON is in [evidence/](evidence/).

Unless a section says otherwise, everything here was measured on one machine: Ubuntu 26.04, GNOME 50 Wayland, NVIDIA GeForce GTX 1660.

## Milestone 1: hardware WebGL (2026-09-15)

Electron 44.4.1 (Chromium 152.0.7977.78, Node 24.21.0), native Wayland, **zero Chromium switches**:

| Check | Result |
|---|---|
| WebGL renderer (synthetic + real cad.onshape.com) | `ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1660/PCIe/SSE2, OpenGL ES 3.2)` |
| `getGPUFeatureStatus()` | `webgl: enabled`, `gpu_compositing: enabled`, `rasterization: enabled`, `opengl: enabled_on` |
| Context / max texture size | WebGL2, 32768 |
| Frame pacing | `medianFrameMs` 16.7 (= 59.9 fps, vsync-locked) |
| Onshape browser detection | Accepts the default Electron UA — no unsupported-browser warning, sign-in page renders |
| Negative control (`--disable-gpu`) | Correctly FAILS the gate |

The evidence JSON is in [evidence/](evidence/); re-run the gate with `npm run gpu-check`.

This was captured from a shell confined by `snap.code.code` in complain mode, which permits `userns_create`. The GPU findings are unaffected, but that environment masked the setuid-sandbox requirement described in CLAUDE.md.

**Confirmed in real use (2026-09-16):** sign-in including 2FA works; Onshape's own compatibility check at `/check` passes every row — Browser classified as *Chrome*, Core WebGL + float textures + float buffer blending + float framebuffer rendering + anisotropic filtering + 32-bit indices + high-precision fragment shaders all ✓, GL renderer `ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1660/PCIe/SSE2, OpenGL ES 3.2)`, 834.7M triangles/sec, 621.5M lines/sec, **WebSocket connection ✓** (the transport milestone 4's SpaceMouse bridge needs). Documents load at browser speed. Export works, and prompts for a save location — arguably better than the browser.

The UA then read `OnshapeAppliance/0.1.0`; it now carries `ShapeShell/<version>`, and Onshape still classifies it as Chrome.

## Flatpak end to end (2026-09-18)

Installed with `flatpak install --user --bundle`, for 0.1.0:

| Check | Result |
|---|---|
| Hardware WebGL inside the sandbox | `ANGLE (NVIDIA … GTX 1660, OpenGL ES 3.2)`, maxTex 32768 — milestone 1's criterion holds |
| Chromium sandbox | **on**: every renderer/GPU/utility/zygote/broker runs with `seccomp=2` (seccomp-bpf filter active) and no `--no-sandbox`; zypak supplies `bwrap` zygotes |
| X11 exposure | none under Wayland — `DISPLAY` unset, no `/tmp/.X11-unix` in the sandbox. Flatpak lists `x11` in metadata whenever `fallback-x11` is declared, then withholds it at runtime; that entry is not a hole |
| Bridge | bundled binary runs from `/app/lib/…/resources/bridge`, binds 8181, and receives `-config ~/.config/spacemouse-bridge/config.json`, so host calibration applies |
| Cert pinning from the page | `200 OK` |
| Home directory access | none |
| Desktop integration | `.desktop` and all eight icon sizes exported to `~/.local/share/flatpak/exports` |

The 0.2.0 Flatpak, with extensions, was verified on 2026-09-26: see [extensions-plan.md](extensions-plan.md#phase-5-results-flatpak).

## Formats compared (2026-09-19)

This comparison is why 0.1.0 shipped as a Flatpak only. The formats differ in behaviour, not just packaging:

| | Chromium sandbox | Dock icon / app-grid launcher | Install |
|---|---|---|---|
| **AppImage** | **OFF** | no — not integrated | none (needs libfuse2) |
| **.deb** | on | yes | `sudo apt install ./…deb` |
| **Flatpak** | on (via zypak) | yes | user-level, no sudo |

The AppImage row was measured on a directly run AppImage built with electron-builder's defaults.

*.deb sandbox:* its postinst installs an AppArmor profile (`/etc/apparmor.d/shapeshell`) that grants the binary `userns`, so creating a namespace no longer transitions into the restrictive `unprivileged_userns` profile — the same fix Chrome's own `.deb` uses on 24.04+. Its desktop entry has no `--no-sandbox`.

*.deb metadata:* the target refuses to build without `author.email` and `homepage`. `homepage` is now the GitHub repository, but `author.email` is still a **placeholder on the reserved `.invalid` TLD**; replace it before distributing a `.deb`.
