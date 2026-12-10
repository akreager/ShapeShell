'use strict';

// Builds a release and publishes it on GitHub:
//   npm run release                   build the Flatpak and publish v<version> from package.json
//   npm run release -- --no-publish   build the Flatpak and SHA256SUMS, upload nothing
//
// Publishing goes through a draft, so "latest" never points at a release whose files have
// not all arrived. The notes come from docs/releases/v<version>.md, and GitHub creates the
// tag at HEAD when the draft is published.

const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.join(__dirname, '..');
const pkg = require('../package.json');
const publish = !process.argv.includes('--no-publish');

const [, owner, repo] = pkg.repository.url.match(/github\.com\/([^/]+)\/([^/.]+)/);
const slug = `${owner}/${repo}`;
const tag = `v${pkg.version}`;
const dist = path.join(root, 'dist');
const flatpakName = `${pkg.productName}-${pkg.version}-x86_64.flatpak`;
const notesFile = path.join(root, 'docs', 'releases', `${tag}.md`);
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

async function main() {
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

  run('bash', ['scripts/package.sh', '--linux', 'flatpak', '--publish', 'never']);

  const flatpak = path.join(dist, flatpakName);
  await fs.writeFile(path.join(dist, 'SHA256SUMS'), `${await digest(flatpak, 'sha256')}  ${flatpakName}\n`);
  if (!publish) return console.log(`Prepared ${flatpakName} and SHA256SUMS in dist/ without publishing.`);

  const assets = [flatpakName, 'SHA256SUMS'].map((name) => path.join(dist, name));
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
