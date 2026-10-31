'use strict';

// Builds a release and publishes it on GitHub:
//   npm run release                   build both formats and publish v<version> from package.json
//   npm run release -- --no-publish   build and prepare every file, upload nothing
//
// One electron-builder run produces the Flatpak and the AppImage. The AppImage then gets its
// update information, the line Gear Lever (and AppImageUpdate) read to find newer releases,
// and a .zsync whose SHA-1 tells them whether an installed copy is current. The order matters:
// the .zsync records the SHA-1 of the finished file, so nothing may touch the AppImage after it.
//
// Publishing goes through a draft, because GitHub's "latest" skips drafts: installed copies
// never see a release whose files have not all arrived. The notes come from
// docs/releases/v<version>.md, and GitHub creates the tag at HEAD when the draft is published.

const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const pkg = require('../package.json');
const publish = !process.argv.includes('--no-publish');

const [, owner, repo] = pkg.repository.url.match(/github\.com\/([^/]+)\/([^/.]+)/);
const slug = `${owner}/${repo}`;
const tag = `v${pkg.version}`;
const dist = path.join(root, 'dist');
const appImageName = `${pkg.productName}-${pkg.version}-x86_64.AppImage`;
const zsyncName = `${appImageName}.zsync`;
const flatpakName = `${pkg.productName}-${pkg.version}-x86_64.flatpak`;
const notesFile = path.join(root, 'docs', 'releases', `${tag}.md`);
// The AppImage spec's form for GitHub releases. Gear Lever asks the API for the latest
// release, takes the asset matching the pattern, and strips ".zsync" to find the AppImage
// beside it, so each .zsync is named after its AppImage. This line never changes between
// releases; changing it, or renaming the repository, strands every installed copy.
const updateInformation = `gh-releases-zsync|${owner}|${repo}|latest|${pkg.productName}-*-x86_64.AppImage.zsync`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.error) fail(`${command} could not run: ${result.error.message}`);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function output(command, args) {
  return spawnSync(command, args, { cwd: root, encoding: 'utf8' }).stdout?.trim() || '';
}

async function digest(file, algorithm) {
  return createHash(algorithm).update(await fs.readFile(file)).digest('hex');
}

// The AppImage runtime reserves an ELF section for update information. electron-builder has
// no option to fill it, so it is written after the build, zero-padded to the section's size.
async function embedUpdateInformation(file, text) {
  const handle = await fs.open(file, 'r+');
  try {
    const read = async (position, length) => { const buffer = Buffer.alloc(length); await handle.read(buffer, 0, length, position); return buffer; };
    const header = await read(0, 64);
    if (header.readUInt32BE(0) !== 0x7f454c46 || header[4] !== 2 || header[5] !== 1) throw new Error('Expected a 64-bit little-endian AppImage runtime.');
    const [entrySize, count, namesIndex] = [header.readUInt16LE(0x3a), header.readUInt16LE(0x3c), header.readUInt16LE(0x3e)];
    const table = await read(Number(header.readBigUInt64LE(0x28)), entrySize * count);
    const section = (index) => ({
      name: table.readUInt32LE(index * entrySize),
      offset: Number(table.readBigUInt64LE(index * entrySize + 0x18)),
      size: Number(table.readBigUInt64LE(index * entrySize + 0x20)),
    });
    const names = await read(section(namesIndex).offset, section(namesIndex).size);
    for (let index = 0; index < count; index++) {
      const { name, offset, size } = section(index);
      if (names.toString('latin1', name, names.indexOf(0, name)) !== '.upd_info') continue;
      const data = Buffer.from(text);
      if (data.length >= size) throw new Error('The update information does not fit in the AppImage runtime.');
      await handle.write(Buffer.concat([data, Buffer.alloc(size - data.length)]), 0, size, offset);
      return;
    }
    throw new Error('The AppImage runtime has no .upd_info section.');
  } finally {
    await handle.close();
  }
}

// The AppImage must launch through build/AppRun, which never turns Chromium's sandbox off.
// electron-builder writes its own launcher, which does, and ours replaces it only because
// electron-builder copies the unpacked app over it afterwards: an update could undo that.
async function checkLauncher(appImage) {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'shapeshell-apprun-'));
  try {
    const extracted = spawnSync(appImage, ['--appimage-extract', 'AppRun'], { cwd: scratch, stdio: 'ignore' });
    if (extracted.status !== 0) throw new Error('Could not extract AppRun from the AppImage.');
    const [shipped, ours] = await Promise.all([
      fs.readFile(path.join(scratch, 'squashfs-root', 'AppRun')),
      fs.readFile(path.join(root, 'build', 'AppRun')),
    ]);
    if (!shipped.equals(ours)) throw new Error("The AppImage's AppRun is not build/AppRun, so it may drop Chromium's sandbox. Check scripts/after-pack.js.");
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

async function main() {
  if (spawnSync('zsyncmake', ['-V']).error) fail('zsyncmake was not found. Install it with: sudo apt install zsync');
  if (spawnSync('readelf', ['--version']).error) fail('readelf was not found. Install it with: sudo apt install binutils');
  const head = output('git', ['rev-parse', 'HEAD']);
  if (publish) {
    if (spawnSync('gh', ['auth', 'status']).status !== 0) fail('Sign in to GitHub first: gh auth login');
    if (output('git', ['status', '--porcelain'])) fail('Commit or stash your changes first; a release is built from a clean checkout.');
    if (!output('git', ['branch', '--remotes', '--contains', head])) fail('Push this commit first; the release is tagged at it.');
    if (spawnSync('gh', ['release', 'view', tag, '--repo', slug]).status === 0) fail(`${tag} is already released or drafted. Bump the version in package.json first.`);
    const remoteTag = output('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]).split(/\s/)[0];
    if (remoteTag && remoteTag !== head) fail(`${tag} already exists on origin at another commit.`);
    await fs.access(notesFile).catch(() => fail(`Write the release notes first: ${path.relative(root, notesFile)}`));
  }

  run('bash', ['scripts/package.sh', '--linux', 'flatpak', 'AppImage', '--publish', 'never']);

  const appImage = path.join(dist, appImageName);
  await checkLauncher(appImage);
  await embedUpdateInformation(appImage, updateInformation);
  const zsync = path.join(dist, zsyncName);
  await fs.rm(zsync, { force: true });
  // The versioned file in this release, not "latest", so a download always matches the
  // SHA-1 it was checked against.
  run('zsyncmake', ['-u', `https://github.com/${slug}/releases/download/${tag}/${appImageName}`, '-o', zsync, appImage]);
  const sums = [];
  for (const name of [appImageName, flatpakName]) sums.push(`${await digest(path.join(dist, name), 'sha256')}  ${name}\n`);
  await fs.writeFile(path.join(dist, 'SHA256SUMS'), sums.join(''));

  // Check the result the way Gear Lever reads it.
  if (!output('readelf', ['--string-dump=.upd_info', '--wide', appImage]).includes(updateInformation)) fail('The update information is not in the AppImage.');
  const zsyncHeader = (await fs.readFile(zsync, 'latin1')).split('\n\n', 1)[0];
  if (zsyncHeader.match(/^SHA-1: ([0-9a-f]{40})$/m)?.[1] !== await digest(appImage, 'sha1')) fail('The .zsync does not describe the AppImage beside it.');
  console.log(`\nEmbedded update information: ${updateInformation}`);
  if (!publish) return console.log(`Prepared ${appImageName}, ${zsyncName}, ${flatpakName} and SHA256SUMS in dist/ without publishing.`);

  const assets = [appImageName, zsyncName, flatpakName, 'SHA256SUMS'].map((name) => path.join(dist, name));
  const created = spawnSync('gh', ['release', 'create', tag, '--repo', slug, '--draft', '--target', head,
    '--title', `${pkg.productName} ${pkg.version}`, '--notes-file', notesFile, ...assets], { cwd: root, stdio: 'inherit' });
  if (created.status !== 0) {
    spawnSync('gh', ['release', 'delete', tag, '--repo', slug, '--yes'], { cwd: root, stdio: 'inherit' });
    fail('Creating the draft release failed; any partial draft was deleted.');
  }
  const published = spawnSync('gh', ['release', 'edit', tag, '--repo', slug, '--draft=false', '--latest'], { cwd: root, stdio: 'inherit' });
  if (published.status !== 0) fail(`The draft is complete but was not published. Publish it with: gh release edit ${tag} --repo ${slug} --draft=false --latest`);
  spawnSync('git', ['fetch', '--tags', 'origin'], { cwd: root, stdio: 'inherit' });
  console.log(`Published https://github.com/${slug}/releases/tag/${tag}`);
}

main().catch((error) => fail(error.message));
