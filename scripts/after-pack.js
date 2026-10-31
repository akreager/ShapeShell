// electron-builder afterPack hook: puts ShapeShell's AppImage launcher, build/AppRun,
// into the unpacked app. The AppImage target writes its own AppRun into its staging
// folder and then copies the unpacked app over it, so this one wins. Other targets carry
// it unused. Why the default launcher is unacceptable is at the top of build/AppRun.
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async (context) => {
  if (context.electronPlatformName !== 'linux') return;
  const destination = path.join(context.appOutDir, 'AppRun');
  await fs.copyFile(path.join(context.packager.projectDir, 'build', 'AppRun'), destination);
  await fs.chmod(destination, 0o755);
};
